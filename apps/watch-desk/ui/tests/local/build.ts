// Bundle the production panel with in-memory data and session boundaries only.
const result = await Bun.build({
  entrypoints: [
    import.meta.dir + (process.argv[2] === "source" ? "/source-fixture.ts" : "/fixture.tsx"),
  ],
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "synthetic-services",
      setup(build) {
        build.onResolve({ filter: /^\.\/source-data$/ }, ({ importer }) => {
          if (importer.endsWith("/anchor-data.ts"))
            return {
              path: new URL("../../src/components/source-data.ts", import.meta.url).pathname,
            };
        });
        // The real session module imports timezone validation, outside this fixture.
        build.onResolve({ filter: /^moment-timezone$/ }, ({ importer }) => {
          if (
            importer.endsWith("/components/session.tsx") ||
            importer.endsWith("/components/display-time.ts")
          )
            return { path: import.meta.dir + "/page-boundaries.tsx" };
        });
        build.onResolve({ filter: /^\.\.\/hooks\/useIdentity$/ }, ({ importer }) => {
          if (importer.endsWith("/components/notifications.tsx"))
            return { path: import.meta.dir + "/page-boundaries.tsx" };
        });
        const boundaries = new Set([
          "moment-timezone",
          "calendar-time",
          "display-time",
          "day-timeline",
          "anchor-history",
          "personnel-planning",
          "personnel-planning-data",
          "watch-turnover-panel",
          "watch-catchup",
          "message-map",
          "draft-editor",
          "message-summary",
          "structured-message",
          "message-lifecycle",
          "message-acknowledgement",
        ]);
        build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
          const page = /\/(pages\/calendar|components\/message-(reader|search-card))\.tsx$/;
          if (!page.test(importer)) return;
          if (boundaries.has(path.split("/").at(-1)!))
            return { path: import.meta.dir + "/page-boundaries.tsx" };
          if (
            path === "../components/source-data" ||
            path === "../components/session" ||
            path === "../components/settings-data"
          )
            return { path: import.meta.dir + "/services.ts" };
        });
        build.onResolve(
          {
            filter:
              /^(\.\/(source-data|session|session-access|settings-data)|@defense-unicorns\/ark-ui)$/,
          },
          // One module instance keeps exception identity across the aliases.
          () => ({ path: import.meta.dir + "/services.ts" }),
        );
      },
    },
  ],
});
if (!result.success) throw new AggregateError(result.logs);
for (const output of result.outputs) {
  if (output.path.endsWith(".js")) process.stdout.write(await output.text());
  if (output.path.endsWith(".css"))
    process.stdout.write(
      "document.head.appendChild(document.createElement('style')).textContent=" +
        JSON.stringify(await output.text()) +
        ";",
    );
}
