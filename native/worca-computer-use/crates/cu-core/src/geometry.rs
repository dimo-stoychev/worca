//! Screen geometry. `Point`, `Size` and `Rect` are in screen points unless a name
//! or a doc says px.

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Size {
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Point {
    pub fn new(x: f64, y: f64) -> Self {
        Point { x, y }
    }

    /// Distance to another point.
    pub fn distance(self, o: Point) -> f64 {
        ((self.x - o.x).powi(2) + (self.y - o.y).powi(2)).sqrt()
    }
}

impl Size {
    pub fn new(w: f64, h: f64) -> Self {
        Size { w, h }
    }
}

impl Rect {
    pub fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        Rect { x, y, w, h }
    }

    pub fn right(&self) -> f64 {
        self.x + self.w
    }

    pub fn bottom(&self) -> f64 {
        self.y + self.h
    }

    pub fn center(&self) -> Point {
        Point::new(self.x + self.w / 2.0, self.y + self.h / 2.0)
    }

    pub fn is_empty(&self) -> bool {
        self.w <= 0.0 || self.h <= 0.0
    }

    /// Left and top edges are inside; right and bottom are not.
    pub fn contains(&self, p: Point) -> bool {
        p.x >= self.x && p.x < self.right() && p.y >= self.y && p.y < self.bottom()
    }

    pub fn intersects(&self, o: &Rect) -> bool {
        !self.is_empty()
            && !o.is_empty()
            && self.x < o.right()
            && o.x < self.right()
            && self.y < o.bottom()
            && o.y < self.bottom()
    }

    /// The smallest rectangle holding both.
    pub fn union(&self, o: &Rect) -> Rect {
        if self.is_empty() {
            return *o;
        }
        if o.is_empty() {
            return *self;
        }
        let x = self.x.min(o.x);
        let y = self.y.min(o.y);
        Rect::new(x, y, self.right().max(o.right()) - x, self.bottom().max(o.bottom()) - y)
    }

    /// Points to px: multiply by `scale` (px per point).
    pub fn scaled(&self, scale: f64) -> Rect {
        Rect::new(self.x * scale, self.y * scale, self.w * scale, self.h * scale)
    }
}

/// Maps between a frame's px and screen points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Space {
    /// Px per point.
    pub scale: f64,
    /// Screen position, in points, of the frame's top-left corner.
    pub origin: Point,
}

impl Space {
    pub fn new(scale: f64, origin: Point) -> Self {
        Space { scale, origin }
    }

    /// A px position in the frame to screen points.
    pub fn px_to_point(&self, px: Point) -> Point {
        Point::new(self.origin.x + px.x / self.scale, self.origin.y + px.y / self.scale)
    }

    /// Screen points to a px position in the frame.
    pub fn point_to_px(&self, p: Point) -> Point {
        Point::new((p.x - self.origin.x) * self.scale, (p.y - self.origin.y) * self.scale)
    }

    pub fn rect_to_px(&self, r: &Rect) -> Rect {
        let tl = self.point_to_px(Point::new(r.x, r.y));
        Rect::new(tl.x, tl.y, r.w * self.scale, r.h * self.scale)
    }
}

/// The 0–1000 normalized space the model uses, over a whole captured frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FrameSpace {
    /// Size of the whole frame in px.
    pub px: Size,
    /// Px per point.
    pub scale: f64,
    /// Screen position, in points, of the frame's top-left corner.
    pub origin: Point,
}

impl FrameSpace {
    pub const NORM: f64 = 1000.0;

    pub fn new(px: Size, scale: f64, origin: Point) -> Self {
        FrameSpace { px, scale, origin }
    }

    /// Normalized (0–1000, clamped) to screen points.
    pub fn norm_to_screen(&self, nx: f64, ny: f64) -> Point {
        let fx = nx.clamp(0.0, Self::NORM) / Self::NORM * self.px.w;
        let fy = ny.clamp(0.0, Self::NORM) / Self::NORM * self.px.h;
        Space::new(self.scale, self.origin).px_to_point(Point::new(fx, fy))
    }

    /// Screen points to normalized (0–1000), not clamped.
    pub fn screen_to_norm(&self, p: Point) -> (f64, f64) {
        let px = Space::new(self.scale, self.origin).point_to_px(p);
        (px.x / self.px.w * Self::NORM, px.y / self.px.h * Self::NORM)
    }

    pub fn rect_to_norm(&self, r: &Rect) -> Rect {
        let (x0, y0) = self.screen_to_norm(Point::new(r.x, r.y));
        let (x1, y1) = self.screen_to_norm(Point::new(r.right(), r.bottom()));
        Rect::new(x0, y0, x1 - x0, y1 - y0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-6
    }

    #[test]
    fn frame_space_one_x_origin_zero() {
        let f = FrameSpace::new(Size::new(1440.0, 900.0), 1.0, Point::default());
        let p = f.norm_to_screen(500.0, 500.0);
        assert!(near(p.x, 720.0) && near(p.y, 450.0));
        // The live probe's Apple-menu answer.
        let a = f.norm_to_screen(26.0, 11.0);
        assert!((a.x - 37.44).abs() < 0.1 && (a.y - 9.9).abs() < 0.1);
    }

    #[test]
    fn frame_space_retina() {
        let f = FrameSpace::new(Size::new(1280.0, 800.0), 2.0, Point::default());
        let p = f.norm_to_screen(1000.0, 1000.0);
        assert!(near(p.x, 640.0) && near(p.y, 400.0));
    }

    #[test]
    fn frame_space_second_and_negative_origin() {
        let f = FrameSpace::new(Size::new(1280.0, 800.0), 2.0, Point::new(1440.0, 0.0));
        let p = f.norm_to_screen(500.0, 500.0);
        assert!(near(p.x, 1760.0) && near(p.y, 200.0));
        let n = FrameSpace::new(Size::new(1280.0, 800.0), 2.0, Point::new(-1280.0, -100.0));
        let p = n.norm_to_screen(0.0, 0.0);
        assert!(near(p.x, -1280.0) && near(p.y, -100.0));
        let q = n.norm_to_screen(1000.0, 1000.0);
        assert!(near(q.x, -640.0) && near(q.y, 300.0));
    }

    #[test]
    fn frame_space_clamps() {
        let f = FrameSpace::new(Size::new(1000.0, 1000.0), 1.0, Point::new(10.0, 20.0));
        assert_eq!(f.norm_to_screen(-5.0, 2000.0), Point::new(10.0, 1020.0));
        assert_eq!(f.norm_to_screen(1500.0, -1.0), Point::new(1010.0, 20.0));
    }

    #[test]
    fn frame_space_round_trips_and_rects() {
        let f = FrameSpace::new(Size::new(1280.0, 800.0), 2.0, Point::new(-640.0, 30.0));
        let p = f.norm_to_screen(123.0, 456.0);
        let (nx, ny) = f.screen_to_norm(p);
        assert!(near(nx, 123.0) && near(ny, 456.0));
        let r = f.rect_to_norm(&Rect::new(-640.0, 30.0, 320.0, 200.0));
        assert!(near(r.x, 0.0) && near(r.y, 0.0) && near(r.w, 500.0) && near(r.h, 500.0));
    }

    #[test]
    fn contains_is_half_open() {
        let r = Rect::new(10.0, 10.0, 20.0, 20.0);
        assert!(r.contains(Point::new(10.0, 10.0)));
        assert!(!r.contains(Point::new(30.0, 15.0)));
    }

    #[test]
    fn touching_rects_do_not_intersect() {
        let a = Rect::new(0.0, 0.0, 10.0, 10.0);
        assert!(!a.intersects(&Rect::new(10.0, 0.0, 5.0, 5.0)));
        assert!(a.intersects(&Rect::new(9.0, 9.0, 5.0, 5.0)));
    }

    #[test]
    fn union_ignores_an_empty_side() {
        let a = Rect::new(0.0, 0.0, 10.0, 10.0);
        assert_eq!(a.union(&Rect::default()), a);
        assert_eq!(a.union(&Rect::new(5.0, 5.0, 10.0, 10.0)), Rect::new(0.0, 0.0, 15.0, 15.0));
    }

    #[test]
    fn px_and_points_round_trip_on_a_retina_frame() {
        let s = Space::new(2.0, Point::new(100.0, 50.0));
        let p = Point::new(150.0, 80.0);
        let px = s.point_to_px(p);
        assert_eq!(px, Point::new(100.0, 60.0));
        assert_eq!(s.px_to_point(px), p);
        assert_eq!(s.rect_to_px(&Rect::new(100.0, 50.0, 10.0, 5.0)), Rect::new(0.0, 0.0, 20.0, 10.0));
    }
}
