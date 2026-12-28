import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('public package', () => {
  it('exposes the supported rendering and preview APIs at the package root', async () => {
    const api = await import('../src/index.js');
    expect(Object.keys(api).sort()).toEqual(['DOCX_IMAGE_OMISSIONS_CONTRACT','FONT_HEIGHT_METHOD','PDF_STREAM_CONTRACT','calculateFontHeightAdjustment','composeDocument','composeTaskDocument','createDocxEngine','createPdfEngine','layoutPreviewInSlices','layoutPreviewWindow','loadBundledResources','loadLibraryFonts','normalizeOutputName','normalizeTaskInput','prepareGeneration','readGenerationJson','selectFont','supportedComputedText','supportedComputedTextFormats','supportsGroupSums','supportsRowGroupSummary','validateTemplate']);
    expect(api.supportsGroupSums).toBe(true);
    expect(api.supportsRowGroupSummary).toBe(true);
  });
  it('allows only intended entrypoint and shipped files; never builds on install', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(Object.keys(pkg.exports)).toEqual(['.']);
    expect(pkg.files).not.toContain('src');
    expect(pkg.scripts.postinstall).toBeUndefined();
    expect(pkg.scripts.prepare).toBeUndefined();
  });
});
