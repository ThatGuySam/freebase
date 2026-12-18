import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createDefaultCodecRegistry,
  exportRichTextToHtml,
  getCodec,
  jsonCodec,
  richtextCodec,
  textCodec,
  type ProseMirrorDoc,
} from './index.js';

describe('codecs', () => {
  describe('CodecRegistry', () => {
    it('registers built-in text, json, and richtext codecs', () => {
      const registry = createDefaultCodecRegistry();
      expect(registry.has('text')).toBe(true);
      expect(registry.has('json')).toBe(true);
      expect(registry.has('richtext')).toBe(true);
      expect(registry.list()).toEqual(['text', 'json', 'richtext']);
      expect(getCodec('text')).toBe(textCodec);
      expect(getCodec('json')).toBe(jsonCodec);
      expect(getCodec('richtext')).toBe(richtextCodec);
    });

    it('supports registering custom codecs', () => {
      const registry = createDefaultCodecRegistry();
      registry.register({
        format: 'custom',
        seedFromExternal: () => undefined,
        exportToExternal: () => null,
        seedFromBytes: () => undefined,
        exportToBytes: () => new Uint8Array(),
      });
      expect(registry.has('custom')).toBe(true);
      expect(registry.get('custom')?.format).toBe('custom');
    });
  });

  describe('textCodec', () => {
    it('round-trips UTF-8 text and bytes', () => {
      const doc = new Y.Doc();
      textCodec.seedFromExternal(doc, '# Hello\n\nWorld 🚀');
      expect(textCodec.exportToExternal(doc)).toBe('# Hello\n\nWorld 🚀');

      const bytes = textCodec.exportToBytes(doc);
      const doc2 = new Y.Doc();
      textCodec.seedFromBytes(doc2, bytes);
      expect(textCodec.exportToExternal(doc2)).toBe('# Hello\n\nWorld 🚀');
    });

    it('handles null/undefined as empty string and replaces existing content', () => {
      const doc = new Y.Doc();
      textCodec.seedFromExternal(doc, 'initial');
      textCodec.seedFromExternal(doc, null);
      expect(textCodec.exportToExternal(doc)).toBe('');
    });
  });

  describe('jsonCodec', () => {
    it('round-trips nested objects, arrays, and primitives via Y.Map/Y.Array', () => {
      const doc = new Y.Doc();
      const input = {
        title: 'Roadmap',
        count: 3,
        active: true,
        empty: null,
        tags: ['realtime', 'yjs'],
        nested: { owner: 'eron', scores: [1, 2, 3] },
      };

      jsonCodec.seedFromExternal(doc, input);
      expect(jsonCodec.exportToExternal(doc)).toEqual(input);

      // Verify concurrent edits on separate keys merge cleanly
      const peer = new Y.Doc();
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));

      doc.getMap('content').set('title', 'Updated Roadmap');
      peer.getMap('content').set('count', 4);

      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer));
      expect(jsonCodec.exportToExternal(doc)).toEqual({
        ...input,
        title: 'Updated Roadmap',
        count: 4,
      });
    });

    it('round-trips JSON strings and bytes, including root arrays', () => {
      const doc = new Y.Doc();
      jsonCodec.seedFromExternal(doc, '{"hello":"world"}');
      expect(jsonCodec.exportToExternal(doc)).toEqual({ hello: 'world' });

      const bytes = jsonCodec.exportToBytes(doc);
      const doc2 = new Y.Doc();
      jsonCodec.seedFromBytes(doc2, bytes);
      expect(jsonCodec.exportToExternal(doc2)).toEqual({ hello: 'world' });

      const arrayDoc = new Y.Doc();
      jsonCodec.seedFromExternal(arrayDoc, [1, { a: 'b' }]);
      expect(jsonCodec.exportToExternal(arrayDoc)).toEqual([1, { a: 'b' }]);
    });
  });

  describe('richtextCodec', () => {
    it('round-trips ProseMirror JSON with marks and attributes', () => {
      const doc = new Y.Doc();
      const pmDoc: ProseMirrorDoc = {
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 2 },
            content: [{ type: 'text', text: 'Realtime Docs' }],
          },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Hello ' },
              { type: 'text', text: 'world', marks: [{ type: 'bold' }] },
            ],
          },
        ],
      };

      richtextCodec.seedFromExternal(doc, pmDoc);
      expect(richtextCodec.exportToExternal(doc)).toEqual(pmDoc);
      expect(exportRichTextToHtml(doc)).toBe(
        '<h2>Realtime Docs</h2><p>Hello <strong>world</strong></p>',
      );

      const bytes = richtextCodec.exportToBytes(doc);
      const doc2 = new Y.Doc();
      richtextCodec.seedFromBytes(doc2, bytes);
      expect(richtextCodec.exportToExternal(doc2)).toEqual(pmDoc);
    });

    it('seeds from plain text and simple HTML', () => {
      const plainDoc = new Y.Doc();
      richtextCodec.seedFromExternal(plainDoc, 'First paragraph\n\nSecond paragraph');
      expect(richtextCodec.exportToExternal(plainDoc)).toEqual({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'First paragraph' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Second paragraph' }] },
        ],
      });

      const htmlDoc = new Y.Doc();
      richtextCodec.seedFromExternal(htmlDoc, '<h1>Title</h1><p>Body &amp; text</p>');
      expect(richtextCodec.exportToExternal(htmlDoc)).toEqual({
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 1 },
            content: [{ type: 'text', text: 'Title' }],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Body & text' }],
          },
        ],
      });
    });
  });
});
