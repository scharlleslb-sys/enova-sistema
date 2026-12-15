import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';

/**
 * Menu do botão direito nos campos de texto: sugestões do corretor ortográfico (português),
 * "Adicionar ao dicionário" e recortar/copiar/colar. Fora dos campos, só "Copiar" quando há texto selecionado.
 */
export function setupContextMenu(win: BrowserWindow): void {
  const ses = win.webContents.session;
  try {
    // No Windows o corretor do sistema ignora a lista quando não há o idioma; não é erro.
    ses.setSpellCheckerLanguages(['pt-BR']);
  } catch {
    /* idioma indisponível neste computador */
  }

  win.webContents.on('context-menu', (_e, p) => {
    const items: MenuItemConstructorOptions[] = [];
    if (p.isEditable && p.misspelledWord) {
      if (p.dictionarySuggestions.length) {
        for (const s of p.dictionarySuggestions.slice(0, 6)) {
          items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
        }
      } else {
        items.push({ label: 'Sem sugestões', enabled: false });
      }
      items.push(
        { type: 'separator' },
        { label: 'Adicionar ao dicionário', click: () => ses.addWordToSpellCheckerDictionary(p.misspelledWord) },
        { type: 'separator' },
      );
    }
    if (p.isEditable) {
      items.push(
        { label: 'Desfazer', role: 'undo', enabled: p.editFlags.canUndo },
        { label: 'Refazer', role: 'redo', enabled: p.editFlags.canRedo },
        { type: 'separator' },
        { label: 'Recortar', role: 'cut', enabled: p.editFlags.canCut },
        { label: 'Copiar', role: 'copy', enabled: p.editFlags.canCopy },
        { label: 'Colar', role: 'paste', enabled: p.editFlags.canPaste },
        { label: 'Selecionar tudo', role: 'selectAll' },
      );
    } else if (p.selectionText.trim()) {
      items.push({ label: 'Copiar', role: 'copy' });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}
