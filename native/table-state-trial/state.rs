// Bounded trial. The trusted Core has already validated the resolved window.
// Keep a real, independently readable document across edits. Never rely on the
// JS view for patch acceptance. No references into JS or the receive buffer.
use serde_json::{json, Value as V};
use std::cell::RefCell;
use std::collections::BTreeMap;

mod grid;
struct Document {
    grid: grid::Grid,
    body: V,
    revision: u64,
    fingerprint: String,
    index: BTreeMap<String, String>,
}

fn string<'a>(v: &'a V, k: &str) -> Option<&'a str> {
    v.get(k)?.as_str().filter(|s| !s.is_empty())
}

impl Document {
    fn new(mut message: V) -> Option<Self> {
        let body = message.get_mut("document")?.take();
        if body["template"]["templateId"] != message["id"]
            || body["sections"].as_array()?.len() != 1
            || body["sections"][0]["sourceKind"] != "authored"
        {
            return None;
        }
        string(&message, "id")?;
        let mut index = BTreeMap::new();
        for (id, node) in body["nodes"].as_object()? {
            if node["type"] != "text-block" {
                continue;
            }
            let source = &body["sourceMap"][id];
            let k = string(source, "sourceId")?;
            if source["origin"] != "authored"
                || node["id"] != *id
                || index.insert(k.to_owned(), id.clone()).is_some()
            {
                return None;
            }
        }
        Some(Self {
            grid: grid::Grid::new(&body)?,
            body,
            index,
            revision: message["revision"].as_u64()?,
            fingerprint: string(&message, "fp")?.to_owned(),
        })
    }

    fn apply(&mut self, msg: &V) -> Option<V> {
        let revision = msg["revision"].as_u64()?;
        let fp = string(msg, "fp")?;
        let value = string(msg, "text")?;
        let key = self.index.get(string(msg, "nodeId")?)?;
        let node = &self.body["nodes"][key];
        let run = &node["children"][0];
        let src = &self.body["sourceMap"][string(run, "id")?];
        if msg["id"] != self.body["template"]["templateId"]
            || self.revision != msg["base"].as_u64()?
            || revision != self.revision.checked_add(1)?
            || string(msg, "parent")? != self.fingerprint
            || fp == self.fingerprint
            || node["children"].as_array()?.len() != 1
            || run["type"] != "text"
            || src["origin"] != "authored"
            || string(src, "sourceId")? != string(msg, "part")?
            || string(run, "text")? != string(msg, "before")?
            || value.encode_utf16().count() > 256
            || value.chars().any(char::is_control)
        {
            return None;
        }
        self.grid.invalidate(key)?;
        let answer = json!(revision);
        self.body["nodes"][key]["children"][0]["text"] = V::String(value.to_owned());
        self.revision = revision;
        self.fingerprint = fp.to_owned();
        Some(answer)
    }
}
#[derive(Default)]
struct Session {
    input: Vec<u8>,
    reply: Vec<u8>,
    current: Option<Document>,
}
impl Session {
    fn invoke(&mut self, op: u32) -> Option<()> {
        self.reply.clear();
        match op {
            0 => self.current = None,
            1 => {
                self.current = None;
                self.current = Some(Document::new(serde_json::from_slice(&self.input).ok()?)?);
                serde_json::to_writer(&mut self.reply, &self.current.as_ref()?.grid.meta).ok()?;
            }
            2 => {
                let msg = serde_json::from_slice(&self.input).ok()?;
                let answer = self.current.as_mut()?.apply(&msg)?;
                serde_json::to_writer(&mut self.reply, &answer).ok()?;
            }
            4 | 5 => {
                let doc = self.current.as_mut()?;
                let ask = doc.grid.request(&doc.body, (op - 4) as usize)?;
                serde_json::to_writer(&mut self.reply, &ask).ok()?;
            }
            6 => self
                .current
                .as_mut()?
                .grid
                .accept(serde_json::from_slice(&self.input).ok()?)?,
            3 => serde_json::to_writer(&mut self.reply, &self.current.as_ref()?.body).ok()?,
            _ => return None,
        }
        Some(())
    }
}
thread_local! {static S:RefCell<Session>=RefCell::new(Session::default());}
#[no_mangle]
pub extern "C" fn reserve(n: usize) -> *mut u8 {
    S.with(|s| {
        let mut s = s.borrow_mut();
        s.input.resize(n, 0);
        s.input.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn invoke(op: u32) -> u32 {
    S.with(|s| {
        let mut s = s.borrow_mut();
        let ok = s.invoke(op).is_some();
        // Do not retain an extra serialized document as input.
        if s.input.capacity() > 4096 {
            s.input = Vec::new();
        } else {
            s.input.clear();
        }
        ok as u32
    })
}
#[no_mangle]
pub extern "C" fn ptr() -> *const u8 {
    S.with(|s| s.borrow().reply.as_ptr())
}
#[no_mangle]
pub extern "C" fn len() -> usize {
    S.with(|s| s.borrow().reply.len())
}

#[no_mangle]
pub extern "C" fn frame_ptr(p: usize) -> *const f64 {
    S.with(|s| {
        s.borrow()
            .current
            .as_ref()
            .and_then(|x| x.grid.frame(p))
            .map_or(std::ptr::null(), |a| a.as_ptr())
    })
}
#[no_mangle]
pub extern "C" fn frame_len(p: usize) -> usize {
    S.with(|s| {
        s.borrow()
            .current
            .as_ref()
            .and_then(|x| x.grid.frame(p))
            .map_or(0, |a| a.len())
    })
}
