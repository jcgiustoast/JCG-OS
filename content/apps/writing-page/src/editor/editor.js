// The editor: one ProseMirror view with Write/Edit modes. Edit mode draws marks as
// decorations (see marksPlugin.js); Write mode draws none. Nothing here touches the DOM
// until createEditor() runs, so the module imports cleanly in Node.
import { EditorState, Plugin } from 'prosemirror-state';
import { EditorView, Decoration, DecorationSet } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap, toggleMark, setBlockType } from 'prosemirror-commands';
import {
  history, undo, redo, closeHistory,
} from 'prosemirror-history';
import {
  inputRules, textblockTypeInputRule, wrappingInputRule, undoInputRule,
} from 'prosemirror-inputrules';
import {
  wrapInList, splitListItem, liftListItem, sinkListItem,
} from 'prosemirror-schema-list';
import { schema } from './schema.js';
import { createMarksPlugin, blockTexts } from './marksPlugin.js';
import { applyFixSettled } from './fix.js';

export const PLACEHOLDER = 'Start writing…';

const { heading, paragraph, bullet_list: bulletList, ordered_list: orderedList, list_item: listItem } = schema.nodes;
const { strong, em } = schema.marks;

/** "Start writing…" on an empty draft, as a decoration: no text ever enters the doc. */
export function placeholderPlugin() {
  return new Plugin({
    props: {
      decorations(state) {
        const { doc } = state;
        const only = doc.childCount === 1 ? doc.firstChild : null;
        if (!only || only.type !== paragraph || only.content.size !== 0) return null;
        return DecorationSet.create(doc, [
          Decoration.node(0, only.nodeSize, { class: 'is-placeholder', 'data-placeholder': PLACEHOLDER }),
        ]);
      },
    },
  });
}

function rules() {
  return inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,3})\s$/, heading, (m) => ({ level: m[1].length })),
      wrappingInputRule(/^\s*-\s$/, bulletList),
      wrappingInputRule(
        /^(\d+)\.\s$/, orderedList, (m) => ({ order: +m[1] }),
        (m, node) => node.childCount + node.attrs.order === +m[1],
      ),
    ],
  });
}

function keys() {
  return keymap({
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-y': redo,
    'Mod-b': toggleMark(strong),
    'Mod-i': toggleMark(em),
    Backspace: undoInputRule,
    Enter: splitListItem(listItem),
    Tab: sinkListItem(listItem),
    'Shift-Tab': liftListItem(listItem),
  });
}

/** The nearest list around the selection: {node, pos} or null. */
function listAround(state) {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type === bulletList || node.type === orderedList) return { node, pos: $from.before(d) };
  }
  return null;
}

/** H1–H3 toggle: same level again turns the block back into a paragraph. */
function toggleHeading(level) {
  return (state, dispatch) => {
    const parent = state.selection.$from.parent;
    if (parent.type === heading && parent.attrs.level === level) return setBlockType(paragraph)(state, dispatch);
    return setBlockType(heading, { level })(state, dispatch);
  };
}

/** List toggle: same list type lifts the item out; the other list type switches type in place. */
function toggleList(type) {
  return (state, dispatch) => {
    const around = listAround(state);
    if (!around) return wrapInList(type)(state, dispatch);
    if (around.node.type === type) return liftListItem(listItem)(state, dispatch);
    if (dispatch) dispatch(state.tr.setNodeMarkup(around.pos, type));
    return true;
  };
}

const COMMANDS = {
  h1: toggleHeading(1),
  h2: toggleHeading(2),
  h3: toggleHeading(3),
  bold: toggleMark(strong),
  italic: toggleMark(em),
  bullet: toggleList(bulletList),
  ordered: toggleList(orderedList),
  undo,
  redo,
};

/** Copy of saved JSON with heading levels held to 1–3 (older or foreign docs may carry h4–h6). */
function clampHeadings(json) {
  if (!json || typeof json !== 'object') return json;
  const out = { ...json };
  if (out.type === 'heading') {
    const level = Math.round(Number(out.attrs?.level)) || 1;
    out.attrs = { ...out.attrs, level: Math.min(3, Math.max(1, level)) };
  }
  if (Array.isArray(out.content)) out.content = out.content.map(clampHeadings);
  return out;
}

function toDoc(doc) {
  if (doc == null) return schema.topNodeType.createAndFill();
  const node = schema.nodeFromJSON(clampHeadings(typeof doc === 'string' ? JSON.parse(doc) : doc));
  node.check();
  return node;
}

/**
 * createEditor(mount, {doc, mode, dismissed, voiceMarks, onChange(docJson), onMarkClick(mark, rect),
 * onMarks(list)}). A bad doc throws rather than opening empty, so autosave can never overwrite a
 * draft with nothing.
 */
export function createEditor(mount, {
  doc, mode = 'write', dismissed = [], voiceMarks = [], onChange, onMarkClick, onMarks,
} = {}) {
  const options = { mode, dismissed, voiceMarks };
  const marks = createMarksPlugin({
    getOptions: () => options,
    onMarkClick: (mark, rect) => onMarkClick?.(mark, rect),
    onMarks: (list) => onMarks?.(list),
  });

  const state = EditorState.create({
    doc: toDoc(doc),
    plugins: [rules(), keys(), keymap(baseKeymap), history(), marks.plugin, placeholderPlugin()],
  });

  const spots = new Set(); // tapped positions of fixes waiting for the keyboard, kept mapped

  const view = new EditorView(mount, {
    state,
    dispatchTransaction(tr) {
      if (tr.docChanged) for (const s of spots) if (s.pos != null) s.pos = tr.mapping.map(s.pos);
      const next = view.state.apply(tr);
      view.updateState(next);
      if (tr.docChanged) onChange?.(next.doc.toJSON());
    },
  });

  const update = (patch) => {
    Object.assign(options, patch);
    marks.refresh();
  };

  return {
    setMode(next) {
      if (next === 'write' || next === 'edit') update({ mode: next });
    },
    setDismissed(keysList) {
      update({ dismissed: keysList ?? [] });
    },
    setVoiceMarks(list) {
      update({ voiceMarks: list ?? [] });
    },
    getDoc: () => view.state.doc.toJSON(),
    plainBlocks: () => blockTexts(view.state.doc),
    /** Any non-blank text at all (an empty heading or list still counts as empty). */
    hasText: () => /\S/.test(view.state.doc.textContent),
    exec(cmd) {
      const command = COMMANDS[cmd];
      if (!command) return false;
      // a tapped format is its own undo step, not merged with the typing just before it
      const dispatch = cmd === 'undo' || cmd === 'redo' ? view.dispatch : (tr) => view.dispatch(closeHistory(tr));
      const ran = command(view.state, dispatch);
      view.focus();
      return ran;
    },
    /**
     * "Use this": put mark.fix in place of the marked words, as one undo step, then keep the
     * cursor in the page right after it. Does nothing (false) if the words under the mark changed.
     * While the phone keyboard is mid-word it first lets the word commit ('pending'), then applies.
     */
    applyFix(mark) {
      const spot = { pos: marks.clickedAt(mark) };
      spots.add(spot);
      const result = applyFixSettled(view, mark, () => spot.pos, {
        dispatch(tr) {
          spots.delete(spot);
          view.dispatch(closeHistory(tr));
          view.dispatch(closeHistory(view.state.tr)); // typing next starts its own undo step
          view.focus();
        },
        done: () => spots.delete(spot),
      });
      if (result !== 'pending') spots.delete(spot);
      return result;
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
