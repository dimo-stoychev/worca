//! How the model's `open app` text is read, and (on a Mac) what it resolves to.
use cu_macos::input::{classify_app_query, AppQuery};

#[test]
fn a_plain_name_and_a_dot_app_name_are_the_same_name() {
    assert_eq!(classify_app_query("TextEdit"), Some(AppQuery::Name("TextEdit".into())));
    assert_eq!(classify_app_query("TextEdit.app"), Some(AppQuery::Name("TextEdit".into())));
    assert_eq!(classify_app_query("  textedit.APP "), Some(AppQuery::Name("textedit".into())));
    assert_eq!(classify_app_query("\"Google Chrome\""), Some(AppQuery::Name("Google Chrome".into())));
}

#[test]
fn a_path_and_a_bundle_id_are_told_apart() {
    assert_eq!(
        classify_app_query("/System/Applications/TextEdit.app/"),
        Some(AppQuery::Path("/System/Applications/TextEdit.app".into()))
    );
    assert_eq!(classify_app_query("com.apple.TextEdit"), Some(AppQuery::BundleId("com.apple.TextEdit".into())));
}

#[test]
fn nothing_usable_is_none() {
    for bad in ["", "   ", ".app", "/tmp/not-an-app", "a'b", "a\\b"] {
        assert_eq!(classify_app_query(bad), None, "{bad:?}");
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use cu_core::seams::AxCheck;
    use cu_macos::ax::MacAx;

    #[test]
    fn textedit_resolves_to_its_bundle_id() {
        let ax = MacAx::new();
        for q in ["TextEdit", "TextEdit.app", "textedit", "com.apple.TextEdit", "/System/Applications/TextEdit.app"] {
            let a = ax.resolve_app(q).unwrap_or_else(|e| panic!("{q}: {e}"));
            assert_eq!((a.id.as_str(), a.name.as_str()), ("com.apple.TextEdit", "TextEdit"), "{q}");
        }
    }

    #[test]
    fn an_unknown_name_is_a_clear_error() {
        let e = MacAx::new().resolve_app("NoSuchAppAnywhere").unwrap_err();
        assert!(e.message.contains("no app named \"NoSuchAppAnywhere\""), "{}", e.message);
    }
}
