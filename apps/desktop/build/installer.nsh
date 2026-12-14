; Instala o ENOVA em C:\ENOVA (pedido da Enova Informática).
; A tela do instalador ainda permite escolher outra pasta.
; Os DADOS não ficam aqui: ficam em Documentos\ENOVA (ou na pasta escolhida no programa),
; porque a pasta do programa é apagada e recriada a cada atualização.
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "C:\ENOVA"
  SetRegView 32
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "C:\ENOVA"
!macroend
