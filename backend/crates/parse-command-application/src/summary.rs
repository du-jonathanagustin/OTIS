//! One summary attempt. The driver owns scheduling and the lease token.
use sha2::{Digest, Sha256};
use std::future::Future;
pub const PROMPT: &str = "overview-v1";
pub const MAX_ATTEMPTS: i64 = 3;
const LIMIT: usize = 6000;

pub trait Source {
    fn preserved(&self, key: &str) -> impl Future<Output = Option<String>> + Send;
}
pub trait Model {
    fn summarize(&self, source: &str) -> impl Future<Output = Option<Output>> + Send;
}
#[derive(Debug, PartialEq, Eq)]
pub struct Output {
    pub text: String,
    pub truncated: bool,
}
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Ready(Output),
    RetryAfter(i64),
    Failed,
}

pub fn failure(attempt: i64) -> Outcome {
    if attempt >= MAX_ATTEMPTS {
        Outcome::Failed
    } else {
        Outcome::RetryAfter(5 * attempt)
    }
}

pub async fn generate(
    source: &impl Source,
    model: &impl Model,
    key: &str,
    attempt: i64,
) -> Outcome {
    let Some((id, _)) = key.split_once('@') else {
        return Outcome::Failed;
    };
    let Some(raw) = source.preserved(key).await else {
        return failure(attempt);
    };
    if raw.trim().is_empty() || format!("sha256:{:x}", Sha256::digest(raw.as_bytes())) != id {
        return Outcome::Failed;
    }
    let mut end = raw.len().min(LIMIT);
    while !raw.is_char_boundary(end) {
        end -= 1;
    }
    let Some(mut result) = model.summarize(&raw[..end]).await else {
        return failure(attempt);
    };
    if result.text.trim().is_empty() || result.text.len() > 4096 {
        return failure(attempt);
    }
    result.truncated |= end < raw.len();
    Outcome::Ready(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Text(String);
    impl Text {
        fn key(&self) -> String {
            format!("sha256:{:x}@r1", Sha256::digest(self.0.as_bytes()))
        }
    }
    impl Source for Text {
        async fn preserved(&self, _: &str) -> Option<String> {
            Some(self.0.clone())
        }
    }
    struct Stub(bool);
    impl Model for Stub {
        async fn summarize(&self, text: &str) -> Option<Output> {
            assert!(text.len() <= LIMIT);
            self.0.then(|| Output {
                text: "Reading room notice".into(),
                truncated: false,
            })
        }
    }
    #[tokio::test]
    async fn checks_full_identity_before_clipping_at_a_utf8_boundary() {
        let source = Text(format!("{}é", "a".repeat(LIMIT - 1)));
        let result = generate(&source, &Stub(true), &source.key(), 1).await;
        assert!(matches!(
            result,
            Outcome::Ready(Output {
                truncated: true,
                ..
            })
        ));
        for invalid in ["", "different"] {
            let bad = Text(invalid.into());
            assert_eq!(
                generate(&bad, &Stub(true), &source.key(), 1).await,
                Outcome::Failed
            );
        }
    }
    #[tokio::test]
    async fn unavailable_model_is_bounded() {
        let source = Text("Reading room notice".into());
        for (attempt, expected) in [
            (1, Outcome::RetryAfter(5)),
            (2, Outcome::RetryAfter(10)),
            (3, Outcome::Failed),
        ] {
            assert_eq!(
                generate(&source, &Stub(false), &source.key(), attempt).await,
                expected
            );
        }
    }
}
