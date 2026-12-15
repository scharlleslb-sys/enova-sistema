import { useEffect } from 'react';
import { ActionIcon, ColorSwatch, Group, Input, NativeSelect, Popover, Tooltip } from '@mantine/core';
import { RichTextEditor } from '@mantine/tiptap';
import { useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import { IconHighlight, IconHighlightOff } from '@tabler/icons-react';
import { isRichText, RICH_FONT_SIZES, RICH_HIGHLIGHTS, RICH_TEXT_COLORS } from '@enova/contracts';
import '@mantine/tiptap/styles.css';

const SIZE_LABELS: Record<string, string> = {
  '12px': 'Pequeno',
  '14px': 'Normal',
  '16px': 'Médio',
  '18px': 'Grande',
  '20px': 'Maior',
  '24px': 'Título',
};

/** Marca-texto com algumas cores claras. */
function HighlightControl({ editor }: { editor: Editor | null }) {
  const current = useEditorState({
    editor,
    selector: (c) =>
      c.editor?.isActive('highlight') ? ((c.editor.getAttributes('highlight').color as string | undefined) ?? '#fff3bf') : null,
  });
  return (
    <Popover position="bottom" withArrow shadow="md">
      <Popover.Target>
        <RichTextEditor.Control title="Realce (marca-texto)" aria-label="Realce (marca-texto)" active={!!current}>
          <IconHighlight size={16} stroke={1.5} color={current ? '#e8590c' : undefined} />
        </RichTextEditor.Control>
      </Popover.Target>
      <Popover.Dropdown p={6}>
        <Group gap={6}>
          {RICH_HIGHLIGHTS.map((c) => (
            <ColorSwatch
              key={c}
              component="button"
              type="button"
              color={c}
              size={22}
              aria-label={`Realce ${c}`}
              style={{ cursor: 'pointer', outline: current === c ? '2px solid var(--mantine-color-gray-6)' : undefined }}
              onClick={() => editor?.chain().focus().setHighlight({ color: c }).run()}
            />
          ))}
          <Tooltip label="Tirar realce">
            <ActionIcon
              variant="default"
              size={22}
              aria-label="Tirar realce"
              onClick={() => editor?.chain().focus().unsetHighlight().run()}
            >
              <IconHighlightOff size={14} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Converte texto antigo (simples) em parágrafos para o editor. */
export function toEditorHtml(v: string | null | undefined): string {
  if (!v) return '';
  if (isRichText(v)) return v;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return v
    .split('\n')
    .map((l) => `<p>${esc(l)}</p>`)
    .join('');
}

/**
 * Campo de texto com formatação (negrito, itálico, sublinhado, tachado, tamanho, cor, realce, alinhamento, listas).
 * Devolve HTML simples; o servidor limpa qualquer marcação fora da lista permitida.
 */
export function RichTextField({
  label,
  description,
  value,
  onChange,
  readOnly,
  placeholder,
  resetKey,
}: {
  label: string;
  description?: string;
  value: string;
  onChange(html: string): void;
  readOnly?: boolean;
  placeholder?: string;
  /** Muda quando o conteúdo deve ser recarregado de fora (ex.: nova versão da OS). */
  resetKey?: unknown;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: false, heading: false, code: false, codeBlock: false, blockquote: false, horizontalRule: false }),
      TextStyle,
      FontSize,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
    ],
    content: toEditorHtml(value),
    editable: !readOnly,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? '' : e.getHTML()),
    editorProps: { attributes: { 'aria-label': label, 'aria-multiline': 'true', role: 'textbox' } },
  });
  const size = useEditorState({ editor, selector: (c) => (c.editor?.getAttributes('textStyle').fontSize as string | undefined) ?? '' });

  useEffect(() => {
    if (!editor) return;
    editor.commands.setContent(toEditorHtml(value), { emitUpdate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, resetKey]);
  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [editor, readOnly]);

  return (
    <Input.Wrapper label={label} description={description}>
      <RichTextEditor editor={editor} mt={4} variant="subtle" style={{ borderColor: 'var(--mantine-color-gray-4)' }}>
        {!readOnly && (
          <RichTextEditor.Toolbar>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.Bold title="Negrito" aria-label="Negrito" />
              <RichTextEditor.Italic title="Itálico" aria-label="Itálico" />
              <RichTextEditor.Underline title="Sublinhado" aria-label="Sublinhado" />
              <RichTextEditor.Strikethrough title="Tachado" aria-label="Tachado" />
              <RichTextEditor.ClearFormatting title="Limpar formatação" aria-label="Limpar formatação" />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <NativeSelect
                size="xs"
                aria-label="Tamanho da letra"
                value={size}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  const chain = editor!.chain().focus();
                  (v ? chain.setFontSize(v) : chain.unsetFontSize()).run();
                }}
                data={[{ value: '', label: 'Tamanho' }, ...RICH_FONT_SIZES.map((s) => ({ value: s, label: SIZE_LABELS[s] ?? s }))]}
              />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.ColorPicker colors={RICH_TEXT_COLORS} title="Cor da letra" aria-label="Cor da letra" />
              <RichTextEditor.UnsetColor title="Tirar cor da letra" aria-label="Tirar cor da letra" />
              <HighlightControl editor={editor} />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.AlignLeft title="Alinhar à esquerda" aria-label="Alinhar à esquerda" />
              <RichTextEditor.AlignCenter title="Centralizar" aria-label="Centralizar" />
              <RichTextEditor.AlignRight title="Alinhar à direita" aria-label="Alinhar à direita" />
              <RichTextEditor.AlignJustify title="Justificar" aria-label="Justificar" />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.BulletList title="Lista" aria-label="Lista" />
              <RichTextEditor.OrderedList title="Lista numerada" aria-label="Lista numerada" />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.Undo title="Desfazer" aria-label="Desfazer" />
              <RichTextEditor.Redo title="Refazer" aria-label="Refazer" />
            </RichTextEditor.ControlsGroup>
          </RichTextEditor.Toolbar>
        )}
        <RichTextEditor.Content mih={readOnly ? undefined : 140} data-placeholder={placeholder} />
      </RichTextEditor>
      {readOnly && !value && placeholder && <Input.Description mt={4}>{placeholder}</Input.Description>}
    </Input.Wrapper>
  );
}
