//! REST shapes: the start spec, runtime info, session status and result.

use crate::check::{self, from_value, join, present, required_nullable, Check, MAX_SAFE};
use crate::enums::*;
use crate::error::ProtocolError;
use crate::frames::{RuntimeName, SessionResult};
use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Auth {
    pub kind: String,
    pub token: String,
}

impl Auth {
    fn validate(&self, p: &str) -> Check {
        check::lit(&join(p, "kind"), &self.kind, "bearer")?;
        check::text(&join(p, "token"), &self.token, 1, 4096)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProviderSpec {
    pub id: RealtimeProvider,
    pub model: String,
    pub auth: Auth,
}

impl ProviderSpec {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "model"), &self.model, 1, 200)?;
        self.auth.validate(&join(p, "auth"))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrivateApp {
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Policy {
    pub allow_apps: Vec<String>,
    pub deny_apps: Vec<String>,
    pub review_actions: Vec<ActionKind>,
    pub deny_actions: Vec<ActionKind>,
    pub review_words: Vec<String>,
    pub pause_before_ms: u64,
    #[serde(deserialize_with = "required_nullable")]
    pub private_app: Option<PrivateApp>,
    pub max_actions: u64,
    pub max_duration_ms: u64,
    #[serde(deserialize_with = "required_nullable")]
    pub budget_usd: Option<Number>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub review_apps: Option<Vec<String>>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub review_timeout_ms: Option<u64>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub review_on_timeout: Option<TimeoutChoice>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub pause_on_timeout: Option<TimeoutChoice>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub redact_secure_fields: Option<bool>,
}

impl Policy {
    fn validate(&self, p: &str) -> Check {
        check::texts(&join(p, "allowApps"), &self.allow_apps, 1, 256, 1000)?;
        check::texts(&join(p, "denyApps"), &self.deny_apps, 1, 256, 1000)?;
        check::list_len(&join(p, "reviewActions"), self.review_actions.len(), 1000)?;
        check::list_len(&join(p, "denyActions"), self.deny_actions.len(), 1000)?;
        check::texts(&join(p, "reviewWords"), &self.review_words, 1, 200, 1000)?;
        check::int(&join(p, "pauseBeforeMs"), self.pause_before_ms, 0, 30000)?;
        if let Some(a) = &self.private_app {
            check::text(&join(&join(p, "privateApp"), "id"), &a.id, 1, 256)?;
        }
        check::int(&join(p, "maxActions"), self.max_actions, 0, MAX_SAFE)?;
        check::int(&join(p, "maxDurationMs"), self.max_duration_ms, 0, MAX_SAFE)?;
        if let Some(b) = &self.budget_usd {
            check::nonneg(&join(p, "budgetUsd"), b)?;
        }
        if let Some(apps) = &self.review_apps {
            check::texts(&join(p, "reviewApps"), apps, 1, 256, 1000)?;
        }
        if let Some(ms) = self.review_timeout_ms {
            check::int(&join(p, "reviewTimeoutMs"), ms, 0, MAX_SAFE)?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JudgeSpec {
    pub provider: RealtimeProvider,
    pub model: String,
    pub auth: Auth,
}

/// Body of `POST /session`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartSpec {
    pub goal: String,
    pub mode: SessionMode,
    pub provider: ProviderSpec,
    pub policy: Policy,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub judge: Option<JudgeSpec>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub locale: Option<String>,
}

impl StartSpec {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "goal"), &self.goal, 1, 8000)?;
        self.provider.validate(&join(p, "provider"))?;
        self.policy.validate(&join(p, "policy"))?;
        if let Some(j) = &self.judge {
            let jp = join(p, "judge");
            check::text(&join(&jp, "model"), &j.model, 1, 200)?;
            j.auth.validate(&join(&jp, "auth"))?;
        }
        match &self.locale {
            Some(l) => check::text(&join(p, "locale"), l, 1, 35),
            None => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Permissions {
    #[serde(default, deserialize_with = "present", rename = "screen-recording", skip_serializing_if = "Option::is_none")]
    pub screen_recording: Option<PermissionState>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub accessibility: Option<PermissionState>,
    #[serde(default, deserialize_with = "present", rename = "input-monitoring", skip_serializing_if = "Option::is_none")]
    pub input_monitoring: Option<PermissionState>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub microphone: Option<PermissionState>,
}

/// Body of `GET /info`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub api_version: u64,
    pub runtime: RuntimeName,
    pub platform: Platform,
    pub capabilities: Vec<Capability>,
    pub permissions: Permissions,
    pub providers: Vec<RealtimeProvider>,
}

impl RuntimeInfo {
    fn validate(&self, p: &str) -> Check {
        check::int(&join(p, "apiVersion"), self.api_version, 1, MAX_SAFE)?;
        self.runtime.validate(&join(p, "runtime"))?;
        check::list_len(&join(p, "capabilities"), self.capabilities.len(), 50)?;
        check::list_len(&join(p, "providers"), self.providers.len(), 10)
    }
}

/// Body of `GET /session/status`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SessionStatus {
    pub sid: String,
    pub phase: RuntimePhase,
    pub started_at: u64,
    pub last_seq: u64,
}

impl SessionStatus {
    fn validate(&self, p: &str) -> Check {
        check::text(&join(p, "sid"), &self.sid, 1, 200)?;
        check::int(&join(p, "startedAt"), self.started_at, 0, MAX_SAFE)?;
        check::int(&join(p, "lastSeq"), self.last_seq, 0, MAX_SAFE)
    }
}

pub fn parse_start_spec(v: &Value) -> Result<StartSpec, ProtocolError> {
    let s: StartSpec = from_value("startSpec", v)?;
    s.validate("startSpec")?;
    Ok(s)
}

pub fn parse_info(v: &Value) -> Result<RuntimeInfo, ProtocolError> {
    let s: RuntimeInfo = from_value("info", v)?;
    s.validate("info")?;
    Ok(s)
}

pub fn parse_status(v: &Value) -> Result<SessionStatus, ProtocolError> {
    let s: SessionStatus = from_value("status", v)?;
    s.validate("status")?;
    Ok(s)
}

pub fn parse_result(v: &Value) -> Result<SessionResult, ProtocolError> {
    let s: SessionResult = from_value("result", v)?;
    s.validate("result")?;
    Ok(s)
}

/// Any REST body, for code that handles the fixture corpus generically.
#[derive(Debug, Clone, PartialEq)]
pub enum RestMessage {
    StartSpec(StartSpec),
    Info(RuntimeInfo),
    Status(SessionStatus),
    Result(SessionResult),
}

impl RestMessage {
    pub fn to_value(&self) -> Value {
        let v = match self {
            RestMessage::StartSpec(m) => serde_json::to_value(m),
            RestMessage::Info(m) => serde_json::to_value(m),
            RestMessage::Status(m) => serde_json::to_value(m),
            RestMessage::Result(m) => serde_json::to_value(m),
        };
        v.expect("REST bodies serialize to JSON")
    }
}

/// Parse a REST body by its fixture `kind`: `startSpec`, `info`, `status` or `result`.
pub fn parse_rest(kind: &str, v: &Value) -> Result<RestMessage, ProtocolError> {
    match kind {
        "startSpec" => parse_start_spec(v).map(RestMessage::StartSpec),
        "info" => parse_info(v).map(RestMessage::Info),
        "status" => parse_status(v).map(RestMessage::Status),
        "result" => parse_result(v).map(RestMessage::Result),
        other => Err(ProtocolError::invalid("kind", format!("unknown REST kind {other:?}"))),
    }
}
