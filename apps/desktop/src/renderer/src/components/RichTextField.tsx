import { useEffect } from 'react';
import { Input, NativeSelect } from '@mantine/core';
import { RichTextEditor } from '@mantine/tiptap';
import { useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { FontSize, TextStyle } from '@tiptap/extension-text-style';
import { isRichText, RICH_FONT_SIZES } from '@enova/contracts';
import '@mantine/tiptap/styles.css';

const SIZE_LABELS: Record<string, string> = {
  '12px': 'Pequeno',
  '14px': 'Normal',
  '16px': 'Médio',
  '18px': 'Grande',
  '20px': 'Maior',
  '24px': 'Título',
};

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
 * Campo de texto com formatação (negrito, itálico, sublinhado, tachado, tamanho, listas).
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
