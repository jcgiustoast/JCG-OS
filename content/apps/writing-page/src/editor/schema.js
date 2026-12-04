// The document shape: paragraphs, headings 1–3, lists, bold and italic. Nothing else.
// Anything else pasted in (tables, images, h4–h6, links, code) collapses to plain paragraphs.
import { Schema } from 'prosemirror-model';
import { nodes as basic, marks as basicMarks } from 'prosemirror-schema-basic';
import { addListNodes } from 'prosemirror-schema-list';

const heading = {
  ...basic.heading,
  parseDOM: [1, 2, 3].map((level) => ({ tag: `h${level}`, attrs: { level } })),
};

// leafText keeps block text 1:1 with doc positions: a line break counts as one "\n".
const hardBreak = { ...basic.hard_break, leafText: () => '\n' };

const base = new Schema({
  nodes: {
    doc: basic.doc, paragraph: basic.paragraph, heading, text: basic.text, hard_break: hardBreak,
  },
  marks: {},
});

export const schema = new Schema({
  nodes: addListNodes(base.spec.nodes, 'paragraph block*', 'block'),
  marks: { strong: basicMarks.strong, em: basicMarks.em },
});
