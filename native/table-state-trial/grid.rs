// Trial of the first two closed pages of an authored, simple table.
// Rust owns rows, widths, padding, page breaks, border merging and placement.
// Text shaping remains a host service. We send only misses to that service.
use super::{json, V};
const EPS: f64 = 1e-6;
fn pt(v: &V) -> Option<f64> {
    let x = v["value"].as_f64()?;
    match v["unit"].as_str()? {
        "pt" => Some(x),
        "mm" => Some(x * 72. / 25.4),
        _ => None,
    }
}
struct Cell {
    id: String,
    x: f64,
    width: f64,
    top: f64,
    bottom: f64,
    heights: Vec<f64>,
    stale: bool,
}
pub struct Grid {
    xs: Vec<f64>,
    cells: Vec<Cell>,
    top: f64,
    capacity: f64,
    seen: usize,
    frames: [Vec<f64>; 2],
    pub meta: V,
}
impl Grid {
    pub fn new(d: &V) -> Option<Self> {
        let s = &d["sections"][0];
        let t = &d["nodes"][s["rootIds"][0].as_str()?];
        if t["type"] != "table"
            || t["props"]["headerRowCount"] != 0
            || !t["rowGroups"].is_null()
            || !s["header"].is_null()
            || !s["footer"].is_null()
            || t["props"]
                .as_object()?
                .keys()
                .any(|k| !matches!(k.as_str(), "headerRowCount" | "repeatHeaderRows"))
        {
            return None;
        }
        let page = &s["page"];
        let (mut w, mut h) = match page["size"].as_str()? {
            "A4" => (210. * 72. / 25.4, 297. * 72. / 25.4),
            "Letter" => (612., 792.),
            _ => return None,
        };
        if page["orientation"] == "landscape" {
            std::mem::swap(&mut w, &mut h);
        }
        let m = &page["margin"];
        let top = pt(&m["top"])?;
        let left = pt(&m["left"])?;
        let capacity = h - pt(&m["bottom"])? - top;
        let mut xs = vec![0.];
        for col in t["columns"].as_array()? {
            let width = pt(&col["width"])?;
            if width <= 0. {
                return None;
            }
            xs.push(xs.last()? + width);
        }
        let cols = xs.len() - 1;
        if cols == 0 || *xs.last()? > w - left - pt(&m["right"])? + EPS || capacity <= 0. {
            return None;
        }
        let mut cells = Vec::new();
        for row_id in t["rowIds"].as_array()? {
            let r = &d["nodes"][row_id.as_str()?];
            let items = r["cellIds"].as_array()?;
            if items.len() != cols || r["props"]["allowBreak"] != true {
                return None;
            }
            for (j, cell_id) in items.iter().enumerate() {
                let c = &d["nodes"][cell_id.as_str()?];
                if c["props"]["columnIndex"].as_u64()? as usize != j
                    || c["childIds"].as_array()?.len() != 1
                    || c["props"]
                        .as_object()?
                        .keys()
                        .any(|k| !matches!(k.as_str(), "columnIndex" | "padding"))
                {
                    return None;
                }
                let id = c["childIds"][0].as_str()?;
                let n = &d["nodes"][id];
                let child = &n["children"][0];
                if n["type"] != "text-block"
                    || n["children"].as_array()?.len() != 1
                    || child["type"] != "text"
                    || n["props"].as_object()?.keys().any(|k| k != "textStyleId")
                    || !child["textStyleId"].is_null()
                    || !child["styleOverride"].is_null()
                {
                    return None;
                }
                let padding = |side: &str| c["props"]["padding"].get(side).map_or(Some(4.), pt);
                let l = padding("left")?;
                let width = xs[j + 1] - xs[j] - l - padding("right")?;
                if width <= 0. {
                    return None;
                }
                cells.push(Cell {
                    id: id.to_owned(),
                    width,
                    x: left + xs[j] + l,
                    top: padding("top")?,
                    bottom: padding("bottom")?,
                    heights: vec![],
                    stale: true,
                });
            }
        }
        for x in &mut xs {
            *x += left;
        }
        let meta = json!({"w":w,"h":h,"table":t["id"],"section":s["sectionId"],"definition":s["definitionId"]});
        Some(Self {
            xs,
            cells,
            top,
            capacity,
            seen: 0,
            frames: [vec![], vec![]],
            meta,
        })
    }
    pub fn invalidate(&mut self, key: &str) -> Option<()> {
        self.cells.iter_mut().find(|c| c.id == key)?.stale = true;
        Some(())
    }
    pub fn accept(&mut self, report: Vec<(usize, Vec<f64>)>) -> Option<()> {
        for (i, lines) in report {
            let c = self.cells.get_mut(i)?;
            if !c.stale
                || lines.is_empty()
                || lines.iter().any(|v| {
                    !v.is_finite() || *v <= 0. || *v + c.top + c.bottom > self.capacity + EPS
                })
            {
                return None;
            }
            if c.heights != lines {
                self.frames[0].clear();
                self.frames[1].clear();
                c.heights = lines;
            }
            c.stale = false;
        }
        Some(())
    }
    pub fn request(&mut self, doc: &V, page: usize) -> Option<V> {
        let cols = self.xs.len() - 1;
        let total = self.cells.len() / cols;
        loop {
            let mut missing = vec![];
            for (i, c) in self.cells[..self.seen * cols]
                .iter()
                .enumerate()
                .filter(|(_, c)| c.stale)
            {
                let block = &doc["nodes"][&c.id];
                missing.push(json!([
                    i,
                    c.id,
                    doc["sourceMap"][&c.id]["sourceId"],
                    block["children"][0]["text"],
                    c.width,
                    block["props"]["textStyleId"]
                ]));
            }
            if !missing.is_empty() {
                return Some(json!(missing));
            }
            if self.frames.get(page)?.is_empty() && !self.layout(page)? {
                if self.seen >= total {
                    return None;
                }
                self.seen = (self.seen + 8).min(total);
                continue;
            }
            return Some(json!([]));
        }
    }
    pub fn frame(&self, p: usize) -> Option<&[f64]> {
        self.frames.get(p).map(Vec::as_slice)
    }
    // The partially painted row can continue on the next page. Advance each
    // crossing line with its top padding, recomputing only subsequent row starts.
    fn layout(&mut self, target: usize) -> Option<bool> {
        let cols = self.xs.len() - 1;
        let cells = &self.cells[..self.seen * cols];
        let mut offsets: Vec<Vec<f64>> = cells
            .iter()
            .map(|c| {
                let mut y = c.top;
                c.heights
                    .iter()
                    .map(|h| {
                        let v = y;
                        y += h;
                        v
                    })
                    .collect()
            })
            .collect();
        let mut from = 0.;
        let mut measured = 0;
        for p in 0..=target {
            let cut = from + self.capacity;
            let mut y = 0.;
            let mut bands = Vec::new();
            let mut lines = Vec::new();
            let mut released = 0;
            let mut guard = false;
            for row in 0..self.seen {
                if y > cut + EPS {
                    guard = true;
                    measured = measured.max((row / 8 + 1) * 8);
                    break;
                }
                let mut height: f64 = 0.;
                let mut ink = false;
                for i in row * cols..(row + 1) * cols {
                    let c = &cells[i];
                    let mut carry = 0.;
                    for (j, offset) in offsets[i].iter_mut().enumerate() {
                        let h = c.heights[j];
                        if y + *offset < from - EPS {
                            continue;
                        }
                        if carry == 0.
                            && y + *offset < cut + c.top - EPS
                            && y + *offset + h + c.bottom > cut + EPS
                        {
                            carry = cut + c.top - y - *offset;
                        }
                        *offset += carry;
                        if y + *offset + h <= cut + EPS {
                            ink = true;
                            lines.push([i as f64, j as f64, c.x, self.top + (y + *offset) - from]);
                        }
                    }
                    height = height.max(offsets[i].last()? + c.heights.last()? + c.bottom);
                }
                if y + height <= cut + EPS {
                    released = row + 1
                }
                if ink && y < cut - EPS {
                    if bands.is_empty() {
                        bands.push(self.top + y.max(from) - from)
                    }
                    bands.push(self.top + (y + height).min(cut) - from);
                }
                y += height;
            }
            if !guard {
                return Some(false);
            }
            if bands.len() < 2 {
                return None;
            }
            for (q, &end) in bands.iter().enumerate().skip(1) {
                if end <= bands[q - 1] + EPS {
                    return None;
                }
            }
            let out = &mut self.frames[p];
            out.clear();
            out.extend([
                measured as f64,
                (measured - released) as f64,
                lines.len() as f64,
            ]);
            for a in lines {
                out.extend(a)
            }
            // Match the original table's first-encounter border ordering.
            let hor = |y: f64| [self.xs[0], y, self.xs[cols], y];
            out.extend(hor(bands[0]));
            out.extend(hor(bands[1]));
            for x in &self.xs {
                out.extend([*x, bands[0], *x, *bands.last()?]);
            }
            for y in &bands[2..] {
                out.extend(hor(*y));
            }
            from = cut;
        }
        Some(true)
    }
}
