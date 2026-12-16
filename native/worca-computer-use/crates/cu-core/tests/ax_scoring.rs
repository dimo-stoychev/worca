//! Pure label scoring and snap choice on synthetic element lists.
use cu_core::ax_score::{choose, score, smallest_containing, Candidate, Choice, MATCH_SCORE, SNAP_RADIUS};
use cu_core::geometry::{Point, Rect};

fn cand(label: &str, x: f64, y: f64, w: f64, h: f64) -> Candidate {
    Candidate { label: label.into(), frame: Rect::new(x, y, w, h) }
}

#[test]
fn exact_and_case_insensitive_score_one() {
    assert_eq!(score("Save", "save"), 1.0);
}

#[test]
fn extra_words_are_penalised() {
    assert!(score("Save", "Save As") >= MATCH_SCORE);
    assert!(score("Save", "Save a copy to the cloud now") < MATCH_SCORE);
}

#[test]
fn prefix_matches_and_unrelated_does_not() {
    assert!(score("Sub", "Submit") >= MATCH_SCORE);
    assert!(score("Cancel", "Submit") < MATCH_SCORE);
    assert_eq!(score("", "Submit"), 0.0);
}

#[test]
fn match_when_point_element_scores() {
    let list = [cand("Submit", 0.0, 0.0, 80.0, 30.0)];
    let c = choose(Point::new(10.0, 10.0), "Submit", &list);
    assert_eq!(c, Choice::Match(0));
}

#[test]
fn snaps_to_nearest_matching_within_radius() {
    let list = [cand("Cancel", 0.0, 0.0, 80.0, 30.0), cand("Submit", 100.0, 0.0, 80.0, 30.0)];
    let c = choose(Point::new(50.0, 10.0), "Submit", &list);
    assert_eq!(c, Choice::Snapped(1));
}

#[test]
fn equal_distance_higher_score_wins_then_nearer() {
    // Both 20 pt from the point; "Save As" scores lower than "Save".
    let list = [cand("Save As", 70.0, 0.0, 20.0, 20.0), cand("Save", 10.0, 0.0, 20.0, 20.0)];
    let p = Point::new(50.0, 10.0);
    assert_eq!(choose(p, "Save", &list), Choice::Snapped(1));
    // Same score: the nearer one wins.
    let list = [cand("Save", 100.0, 0.0, 20.0, 20.0), cand("Save", 10.0, 0.0, 20.0, 20.0)];
    assert_eq!(choose(p, "Save", &list), Choice::Snapped(1));
}

#[test]
fn overlapping_elements_pick_smallest_holding_point() {
    let list = [cand("Window", 0.0, 0.0, 500.0, 500.0), cand("Group", 10.0, 10.0, 100.0, 100.0), cand("OK", 20.0, 20.0, 30.0, 20.0)];
    assert_eq!(smallest_containing(Point::new(25.0, 25.0), &list), Some(2));
    assert_eq!(smallest_containing(Point::new(300.0, 300.0), &list), Some(0));
    assert_eq!(smallest_containing(Point::new(900.0, 900.0), &list), None);
}

#[test]
fn exact_name_beyond_radius_snaps_only_when_unique() {
    let far = SNAP_RADIUS + 400.0;
    let list = [cand("Other", 0.0, 0.0, 10.0, 10.0), cand("Submit", far, 0.0, 10.0, 10.0)];
    assert_eq!(choose(Point::new(0.0, 0.0), "Submit", &list), Choice::Snapped(1));
    let two = [cand("Submit", far, 0.0, 10.0, 10.0), cand("Submit", far, 500.0, 10.0, 10.0)];
    assert_eq!(choose(Point::new(0.0, 0.0), "Submit", &two), Choice::Mismatch(None));
}

#[test]
fn mismatch_reports_found_label_index() {
    let list = [cand("Cancel", 0.0, 0.0, 80.0, 30.0)];
    assert_eq!(choose(Point::new(5.0, 5.0), "Submit", &list), Choice::Mismatch(Some(0)));
    assert_eq!(choose(Point::new(500.0, 5.0), "Submit", &list), Choice::Mismatch(None));
}
