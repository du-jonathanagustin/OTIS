use parse_command_parser_api::*;

pub const TYPES: &[&str] = &[
    "OPTASK AAW",
    "OPTASK ASUW",
    "OPTASK ASW",
    "OPTASK COMMS",
    "OPTASK COP-CTP",
    "OPTASK EW",
    "OPTASK GENERAL",
    "OPTASK IM",
    "OPTASK LINK",
    "OPTASK LINK ID SUPP",
    "OPTASK MCM",
    "OPTASK MINING",
    "OPTASK NUC",
    "OPTASK RAS",
];
pub const BASELINE: &str = "usmtf-2003-subset-v1";
pub const EXAMPLES: &str = "observed-optask-extensions-v1";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Profile {
    Baseline,
    Examples,
}
impl Profile {
    pub fn name(self) -> &'static str {
        match self {
            Self::Baseline => BASELINE,
            Self::Examples => EXAMPLES,
        }
    }
    pub fn inferential(self) -> bool {
        self == Self::Examples
    }
}
pub(crate) use parse_command_parser_api::linear::required as field;
pub(crate) fn arity(r: &RecordView<'_>, min: usize, max: usize) -> Result<(), ParseFailure> {
    linear::arity(
        r,
        min,
        max,
        ParseFailure::new(ErrorKind::MalformedInput, "record_layout"),
    )
}
pub(crate) fn select(input: &MessageView<'_>) -> Option<Profile> {
    if !TYPES.contains(&input.message_type) {
        return None;
    }
    use parse_command_sets::msgid::{self, Layout};
    let version = match input.message_type {
        "OPTASK AAW" => "B.1.01.13",
        "OPTASK COP-CTP" => "B.1.01.03",
        "OPTASK LINK" => "B.1.02.04",
        _ => "B.1.01.12",
    };
    if msgid::layout(input, version)? == Layout::Extended {
        return Some(Profile::Examples);
    }
    (matches!(
        input.message_type,
        "OPTASK LINK" | "OPTASK MCM" | "OPTASK MINING" | "OPTASK NUC" | "OPTASK RAS"
    ))
    .then_some(Profile::Baseline)
}
