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

#[cfg(test)]
mod tests {
    use super::*;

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
