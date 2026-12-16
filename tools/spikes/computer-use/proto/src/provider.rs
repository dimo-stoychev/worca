//! One provider trait behind Gemini Live and OpenAI Realtime.
pub trait Provider {
    fn id(&self) -> &'static str;
    /// Next model line (tool call or text), or None when the stream ended.
    fn next_event(&mut self) -> Option<String>;
}

pub struct GeminiLive;
pub struct OpenAiRealtime;

impl Provider for GeminiLive {
    fn id(&self) -> &'static str { "gemini-live" }
    fn next_event(&mut self) -> Option<String> { None }
}
impl Provider for OpenAiRealtime {
    fn id(&self) -> &'static str { "openai-realtime" }
    fn next_event(&mut self) -> Option<String> { None }
}
