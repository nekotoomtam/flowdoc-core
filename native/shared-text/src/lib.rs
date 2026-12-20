// Browser trial for a single dedicated browser worker, one font per instance.
// All transfers use the private WASM memory. Read the borrowed output before
// making another call. Dropping the instance also releases the entire session.
use std::{
    cell::RefCell,
    collections::{HashMap, VecDeque},
    rc::Rc,
};

const BUDGET: usize = 2 * 1024 * 1024;
const CAPACITY: usize = 1024;
type Key = (String, u64);
#[derive(Default)]
struct Session {
    input: Vec<u8>,
    font: Vec<u8>,
    data: HashMap<Rc<Key>, Rc<[f64]>>,
    order: VecDeque<Rc<Key>>,
    output: Rc<[f64]>,
    breaks: Rc<[u32]>,
    segments: HashMap<Rc<str>, Rc<[u32]>>,
    segment_order: VecDeque<Rc<str>>,
    segment_bytes: usize,
    segmented: usize,
    bytes: usize,
    hits: usize,
    computed: usize,
}
thread_local! {
    static STATE: RefCell<Session> = RefCell::new(Session::default());
    static SEGMENTER: icu_segmenter::LineSegmenterBorrowed<'static> =
        icu_segmenter::LineSegmenter::new_auto(Default::default());
}
fn size_of_entry(key: &Key, output: &[f64]) -> usize {
    key.0.len() + std::mem::size_of_val(output)
}

fn measure(font: &[u8], text: &str, size: f64) -> Option<Rc<[f64]>> {
    let face = rustybuzz::Face::from_slice(font, 0)?;
    let mut buffer = rustybuzz::UnicodeBuffer::new();
    buffer.push_str(text);
    let glyphs = rustybuzz::shape(&face, &[], buffer);
    let mut boundaries = glyphs
        .glyph_infos()
        .iter()
        .map(|i| i.cluster as usize)
        .collect::<Vec<_>>();
    boundaries.sort_unstable();
    boundaries.dedup();
    if boundaries.first() != Some(&0) || boundaries.last()? >= &text.len() {
        return None;
    }
    boundaries.push(text.len());
    let mut offsets = vec![0u32];
    for span in boundaries.windows(2) {
        let part = text.get(span[0]..span[1])?;
        offsets.push(*offsets.last()? + part.encode_utf16().count() as u32);
    }
    let scale = size / f64::from(face.units_per_em());
    let mut ascent = f64::from(face.ascender()) * scale;
    let mut descent = -f64::from(face.descender()) * scale;
    let (mut left, mut right, mut advance) = (0.0_f64, 0.0_f64, 0.0_f64);
    // Header = ascent, descent, left, right, advance. Each glyph is nine
    // numbers including UTF-16 boundaries and an explicit ink-presence bit.
    let mut out = Vec::with_capacity(5 + 9 * glyphs.len());
    out.resize(5, 0.0);
    for (g, p) in glyphs.glyph_infos().iter().zip(glyphs.glyph_positions()) {
        if g.glyph_id == 0 || g.glyph_id > 65535 || p.x_advance < 0 || p.y_advance != 0 {
            return None;
        }
        let i = boundaries.binary_search(&(g.cluster as usize)).ok()?;
        let dx = f64::from(p.x_offset);
        let dy = f64::from(p.y_offset);
        let width = f64::from(p.x_advance) * scale;
        out.extend([
            f64::from(g.glyph_id),
            width,
            dx * scale,
            dy * scale,
            f64::from(offsets[i]),
            f64::from(offsets[i + 1]),
        ]);
        if let Some(b) = face.glyph_bounding_box(rustybuzz::ttf_parser::GlyphId(g.glyph_id as u16))
        {
            let l = (dx + f64::from(b.x_min)) * scale;
            let r = (dx + f64::from(b.x_max)) * scale;
            left = left.min(advance + l);
            right = right.max(advance + r);
            ascent = ascent.max((dy + f64::from(b.y_max)) * scale);
            descent = descent.max(-(dy + f64::from(b.y_min)) * scale);
            out.extend([1.0, l, r]);
        } else {
            out.extend([0.0, 0.0, 0.0]);
        }
        advance += width;
    }
    out[..5].copy_from_slice(&[ascent, descent, left, right, advance]);
    Some(out.into())
}

impl Session {
    fn get(&mut self, size: f64) -> Option<usize> {
        self.output = Rc::default();
        let text = std::str::from_utf8(&self.input).ok()?;
        if text.is_empty() || text.len() > 8192 || !size.is_finite() || size <= 0.0 || size > 4096.0
        {
            return None;
        }
        let key = (text.to_owned(), size.to_bits());
        if let Some(cached) = self.data.get(&key) {
            self.hits += 1;
            self.output = Rc::clone(cached);
        } else {
            let value = measure(&self.font, text, size)?;
            self.computed += 1;
            let cost = size_of_entry(&key, &value);
            if cost <= BUDGET {
                while self.bytes + cost > BUDGET || self.order.len() >= CAPACITY {
                    let stale = self.order.pop_front()?;
                    self.bytes -= size_of_entry(&stale, &self.data.remove(&stale)?);
                }
                self.bytes += cost;
                let shared = Rc::new(key);
                self.order.push_back(Rc::clone(&shared));
                self.data.insert(shared, Rc::clone(&value));
            }
            self.output = value;
        }
        Some(self.output.len())
    }
}
#[no_mangle]
pub extern "C" fn input(len: usize) -> *mut u8 {
    STATE.with_borrow_mut(|s| {
        if len > 4 * 1024 * 1024 {
            return std::ptr::null_mut();
        }
        s.input.resize(len, 0);
        s.input.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn install() -> bool {
    STATE.with_borrow_mut(|s| {
        let bytes = std::mem::take(&mut s.input);
        *s = Session::default();
        if rustybuzz::Face::from_slice(&bytes, 0).is_none() {
            return false;
        }
        s.font = bytes;
        true
    })
}
#[no_mangle]
pub extern "C" fn shape(size: f64) -> usize {
    STATE.with_borrow_mut(|s| s.get(size).unwrap_or(0))
}
#[no_mangle]
pub extern "C" fn output() -> *const f64 {
    STATE.with_borrow(|s| s.output.as_ptr())
}

#[no_mangle]
pub extern "C" fn segment() -> usize {
    STATE.with_borrow_mut(|s| {
        let Ok(text) = std::str::from_utf8(&s.input) else {
            return 0;
        };
        if text.len() > 8192 {
            return 0;
        }
        let mut from = 0usize;
        let mut utf16 = 0u32;
        if let Some(points) = s.segments.get(text) {
            s.breaks = Rc::clone(points);
            return s.breaks.len();
        }
        let mut points = Vec::new();
        SEGMENTER.with(|seg| {
            for at in seg.segment_str(text) {
                utf16 += text[from..at].encode_utf16().count() as u32;
                points.push(utf16);
                from = at;
            }
        });
        s.segmented += 1;
        let cost = text.len() + std::mem::size_of_val(points.as_slice());
        while s.segment_bytes + cost > 256 * 1024 || s.segment_order.len() >= CAPACITY {
            let Some(key) = s.segment_order.pop_front() else {
                return 0;
            };
            let Some(previous) = s.segments.remove(&key) else {
                return 0;
            };
            s.segment_bytes -= key.len() + std::mem::size_of_val(&*previous);
        }
        s.segment_bytes += cost;
        s.breaks = points.into();
        let key = Rc::<str>::from(text);
        s.segment_order.push_back(Rc::clone(&key));
        s.segments.insert(key, Rc::clone(&s.breaks));
        s.breaks.len()
    })
}
#[no_mangle]
pub extern "C" fn boundaries() -> *const u32 {
    STATE.with_borrow(|s| s.breaks.as_ptr())
}
#[no_mangle]
pub extern "C" fn hits() -> usize {
    STATE.with_borrow(|s| s.hits)
}
#[no_mangle]
pub extern "C" fn computed() -> usize {
    STATE.with_borrow(|s| s.computed)
}
#[no_mangle]
pub extern "C" fn retained() -> usize {
    STATE.with_borrow(|s| s.bytes + s.segment_bytes)
}
#[no_mangle]
pub extern "C" fn entries() -> usize {
    STATE.with_borrow(|s| s.data.len())
}
#[no_mangle]
pub extern "C" fn clear() {
    STATE.with_borrow_mut(|s| *s = Session::default());
}

#[no_mangle]
pub extern "C" fn segmented() -> usize {
    STATE.with_borrow(|s| s.segmented)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn put(text: &str) {
        STATE.with_borrow_mut(|s| s.input = text.as_bytes().to_vec());
    }
    #[test]
    fn utf16_and_reuse() {
        clear();
        let text = "รายการสินค้า 😁";
        for _ in 0..2 {
            put(text);
            assert!(segment() > 1);
            STATE.with_borrow(|s| {
                assert_eq!(s.breaks.last(), Some(&(text.encode_utf16().count() as u32)))
            });
        }
        assert_eq!(segmented(), 1);
        for index in 0..1200 {
            put(&format!("{}{}", index, "y ".repeat(100)));
            assert!(segment() > 0);
            assert!(retained() <= 256 * 1024);
        }
        put(text);
        segment();
        assert_eq!(segmented(), 1202);
        clear();
        assert_eq!(retained(), 0);
    }
    #[test]
    fn invalid_input_is_not_cached() {
        clear();
        assert!(input(4194305).is_null());
        put("invalid");
        assert!(!install());
        put("รายการ");
        assert_eq!(shape(12.0), 0);
        assert_eq!(shape(f64::NAN), 0);
        assert_eq!(entries(), 0);
    }
}
