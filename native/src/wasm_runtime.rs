use wasm_bindgen::prelude::*;
use serde_json::json;

// Core-owned measurement adapter. Public browser packaging remains a separate gate.
#[wasm_bindgen]
pub struct FontTextRuntime {
    font: Vec<u8>,
    segmenter: icu_segmenter::LineSegmenterBorrowed<'static>,
}
#[wasm_bindgen]
impl FontTextRuntime {
    #[wasm_bindgen(constructor)]
    pub fn new(font: Vec<u8>) -> Self {
        Self {font, segmenter: icu_segmenter::LineSegmenter::new_auto(Default::default())}
    }
    pub fn breaks(&self,text:&str)->Vec<u32> {
        let mut scalars=text.char_indices().peekable();
        let mut utf16=0u32;
        self.segmenter.segment_str(text).map(|boundary|{
            while let Some(&(byte,ch))=scalars.peek(){
                if byte>=boundary {break;}
                utf16+=ch.len_utf16() as u32;scalars.next();
            }
            utf16
        }).collect()
    }
    pub fn shape(&self,text:&str)->Result<String,JsValue> {
        let face=rustybuzz::Face::from_slice(&self.font,0).ok_or_else(||JsValue::from_str("Invalid font"))?;
        let mut buffer=rustybuzz::UnicodeBuffer::new();buffer.push_str(text);
        let shaped=rustybuzz::shape(&face,&[],buffer);
        let glyphs:Vec<_>=shaped.glyph_infos().iter().zip(shaped.glyph_positions()).map(|(info,pos)|{
            let ink=face.glyph_bounding_box(rustybuzz::ttf_parser::GlyphId(info.glyph_id as u16))
                .map(|b|json!({"xMin":b.x_min,"xMax":b.x_max,"yMin":b.y_min,"yMax":b.y_max}));
            json!({"glyphId":info.glyph_id,"cluster":info.cluster,"safeToBreak":!info.unsafe_to_break(),
                "xAdvance":pos.x_advance,"yAdvance":pos.y_advance,"xOffset":pos.x_offset,"yOffset":pos.y_offset,"ink":ink})
        }).collect();
        Ok(json!({"shaperRevision":"rustybuzz-0.20.1","unitsPerEm":face.units_per_em(),"ascent":face.ascender(),"descent":face.descender(),"glyphs":glyphs}).to_string())
    }
}
