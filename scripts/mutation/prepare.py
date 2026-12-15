#!/usr/bin/env python3
"""Prepare an isolated source snapshot with one switch per decision or comparison."""
import argparse
import ast
from collections import defaultdict
import json
import re
from pathlib import Path
import shutil
import subprocess

from tree_sitter import Language, Parser
import tree_sitter_rust
import tree_sitter_typescript

ROOT = Path(__file__).resolve().parents[2]
LANGUAGES = {"rs": tree_sitter_rust.language, "ts": tree_sitter_typescript.language_typescript,
             "tsx": tree_sitter_typescript.language_tsx}
PARSERS = {key: Parser(Language(factory())) for key, factory in LANGUAGES.items()}

# Probes are emitted only in the scratch tree. The baseline and every mutant use
# the same binary. An unmatched ID returns the original value unchanged.
RUST = """
#[doc(hidden)]
#[allow(dead_code)]
pub(crate) fn __otis_decision(id: usize, value: bool) -> bool {
    static ACTIVE: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    static SEEN: [std::sync::atomic::AtomicBool; CAPACITY] =
        [const { std::sync::atomic::AtomicBool::new(false) }; CAPACITY];
    let active = *ACTIVE.get_or_init(|| std::env::var("OTIS_MUTANT")
        .ok().and_then(|v| v.parse().ok()).unwrap_or(0));
    if active == 0 && !SEEN[id].swap(true, std::sync::atomic::Ordering::Relaxed) {
        eprintln!("OTIS_COVER:{}",id);
    }
    value ^ (id == active)
}
"""
JS = """
const seen = new Set();
const active = Number(process.env.OTIS_MUTANT ?? 0);
globalThis.__otis_decision = (id, value) => {
  if (!active && !seen.has(id)) {
    seen.add(id);
    console.log("OTIS_COVER:" + id);
  }
  return id === active ? !value : value;
};
"""
PY = """
import builtins, os, sys
seen = set()
active = int(os.environ.get("OTIS_MUTANT", 0))
def decide(id, value):
    if not active and id not in seen:
        seen.add(id)
        print("OTIS_COVER:" + str(id), file=sys.stderr)
    return not value if id == active else value
builtins.__otis_decision__ = decide
"""


def treesitter_spans(source, language):
    # Avoid treating bindings named raw as the raw-pointer keyword. Offsets are unchanged.
    parsed = re.sub(rb"\braw\b", b"_rw", source) if language == "rs" else source
    tree = PARSERS[language].parse(parsed)
    if tree.root_node.has_error and language != "tsx":
        raise ValueError("Unsupported syntax before instrumentation")
    selected = {}

    def visit(node, inside=False):
        kind = node.type
        if node.is_error or node.is_missing:
            return
        if kind in {"macro_invocation", "macro_definition", "attribute_item", "const_block",
                    "const_item", "static_item", "literal_type", "type_alias_declaration",
                    "interface_declaration", "associated_type", "enum_declaration", "const_parameter"}:
            return
        if language == "rs":
            prev = node.prev_named_sibling
            while prev and prev.type in {"attribute_item", "line_comment", "block_comment"}:
                if prev.type == "attribute_item" and prev.text.replace(b" ", b"") in {
                    b"#[cfg(test)]", b"#[test]", b"#[tokio::test]"}:
                    return
                prev = prev.prev_named_sibling
            if kind == "function_item":
                if b"const fn" in node.text.split(b"{", 1)[0]:
                    return
                inside = True
        else:
            inside = True
        if inside and kind == "binary_expression":
            op = node.child_by_field_name("operator")
            if op and op.text in {b"==", b"!=", b"===", b"!==", b"<", b">", b"<=", b">="}:
                selected[node.start_byte, node.end_byte] = op.text.decode()
        if inside and kind in {"if_expression", "if_statement", "ternary_expression"}:
            value = node.child_by_field_name("condition")
            while value and value.type == "parenthesized_expression":
                value = value.named_children[0]
            if value and value.type not in {"let_condition", "let_chain", "binary_expression",
                                             "assignment_expression", "sequence_expression"}:
                selected[value.start_byte, value.end_byte] = "condition"
        for child in node.named_children:
            visit(child, inside)

    visit(tree.root_node)
    return selected


def python_spans(source):
    tree = ast.parse(source)
    offsets = [0]
    for line in source.splitlines(keepends=True):
        offsets.append(offsets[-1] + len(line))
    spans = {}
    # Stay inside functions. Import guards, decorators and test discovery remain intact.
    for function in ast.walk(tree):
        if not isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for statement in function.body:
            for node in ast.walk(statement):
                if isinstance(node, (ast.If, ast.IfExp)):
                    value = node.test
                elif isinstance(node, ast.Compare):
                    value = node
                else:
                    continue
                spans[offsets[value.lineno - 1] + value.col_offset,
                      offsets[value.end_lineno - 1] + value.end_col_offset] = "condition"
    return spans


def instrument(path, relative, language, manifest):
    source = path.read_bytes()
    spans = python_spans(source) if language == "py" else treesitter_spans(source, language)
    starts, ends = defaultdict(list), defaultdict(int)
    call = {"py": "__otis_decision__", "rs": "crate::__otis_decision"}.get(
        language, "globalThis.__otis_decision")
    for (start, end), operator in sorted(spans.items(), key=lambda x: (x[0][0], -x[0][1])):
        ident = len(manifest) + 1
        manifest.append({"id": ident, "file": str(relative),
                         "line": source.count(b"\n", 0, start) + 1,
                         "column": start - source.rfind(b"\n", 0, start), "operator": operator})
        starts[start].append(f"{call}({ident}, (".encode())
        ends[end] += 1
    pieces, cursor = [], 0
    for offset in sorted(set(starts) | set(ends)):
        pieces.extend([source[cursor:offset], b"))" * ends[offset], *starts[offset]])
        cursor = offset
    pieces.append(source[cursor:])
    if spans:
        path.write_bytes(b"".join(pieces))


def prepare(work, mode):
    if work == ROOT or ROOT in work.parents:
        raise ValueError("Choose an empty directory outside the source checkout")
    work.mkdir(parents=True, exist_ok=False)
    files = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    manifest = []
    for item in sorted(filter(None, files)):
        relative = Path(item)
        src = ROOT / relative
        dest = work / relative
        if not src.is_file() or src.is_symlink():
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest)
        if mode == "rust" and item.startswith("backend/crates/") and "/src/" in item:
            if item.endswith(".rs") and not item.endswith(("generated.rs", "tests.rs")):
                instrument(dest, relative, "rs", manifest)
        if mode == "ui" and item.startswith("apps/watch-desk/ui/src/"):
            if item.endswith((".ts", ".tsx")) and not any(
                    skip in item for skip in (".test.", "generated.", "/gen/", "/test-utils/")):
                instrument(dest, relative, dest.suffix[1:], manifest)
        if mode == "python" and item.endswith(".py") and not relative.name.startswith("test_"):
            if item.startswith(("backend/tools/", "backend/search/", "docs/tools/", "demo/", "scripts/ci/",
                                "deploy/helm/otis/files/", "deploy/uds/tools/")) and "/tests/" not in item:
                instrument(dest, relative, "py", manifest)
    if mode == "rust":
        for entry in ("lib.rs", "main.rs"):
            for src in work.glob("backend/crates/*/src/" + entry):
                with src.open("a") as handle:
                    handle.write(RUST.replace("CAPACITY", str(len(manifest) + 1)))
    if mode == "ui":
        (work / "coverage.js").write_text(JS)
        modules = Path("apps/watch-desk/node_modules")
        (work / modules).symlink_to(ROOT / modules, target_is_directory=True)
    if mode == "python":
        (work / "sitecustomize.py").write_text(PY)
    (work / "mutants.json").write_text(json.dumps(manifest, indent=2))
    print(f"{mode}: prepared {len(manifest)} mutations in {work}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["rust", "ui", "python"])
    parser.add_argument("scratch", type=Path)
    options = parser.parse_args()
    prepare(options.scratch.resolve(), options.mode)
