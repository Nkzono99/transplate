; A folder build must never silently turn into an installed application.
!macro customInstall
  FileOpen $0 "$INSTDIR\resources\transplate-installed" w
  FileWrite $0 "per-user"
  FileClose $0
!macroend
