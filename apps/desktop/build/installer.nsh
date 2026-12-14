; Tudo do ENOVA fica em C:\ENOVA (pedido da Enova Informática):
;   C:\ENOVA\Programa  -> instalado aqui (apagado e recriado a cada atualização)
;   C:\ENOVA\Dados     -> banco, fotos, backups; criado pelo programa e NUNCA apagado pelo instalador
; A tela do instalador ainda permite escolher outra pasta para o programa.
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "C:\ENOVA\Programa"
  SetRegView 32
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "C:\ENOVA\Programa"
!macroend
