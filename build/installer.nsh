!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Var Option_DesktopShortcut
    Var Option_AutoStartOnBoot
    Var Checkbox_DesktopShortcut_HWND
    Var Checkbox_AutoStart_HWND

    Function optionsPageCreate
      !insertmacro MUI_HEADER_TEXT "安裝選項" "選擇捷徑與開機自動啟動設定"
      
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}

      ${NSD_CreateLabel} 0 0 100% 24u "請選擇安裝程式在安裝 NVIDIA NIM Gateway 時要執行的附加設定："
      Pop $0

      ${NSD_CreateCheckbox} 10u 28u 90% 14u "建立桌面捷徑 (&D)"
      Pop $Checkbox_DesktopShortcut_HWND
      ${If} $Option_DesktopShortcut == "1"
        ${NSD_Check} $Checkbox_DesktopShortcut_HWND
      ${Else}
        ${NSD_Uncheck} $Checkbox_DesktopShortcut_HWND
      ${EndIf}

      ${NSD_CreateCheckbox} 10u 48u 90% 14u "開機時自動啟動 (背景常駐系統匣) (&S)"
      Pop $Checkbox_AutoStart_HWND
      ${If} $Option_AutoStartOnBoot == "1"
        ${NSD_Check} $Checkbox_AutoStart_HWND
      ${Else}
        ${NSD_Uncheck} $Checkbox_AutoStart_HWND
      ${EndIf}

      nsDialogs::Show
    FunctionEnd

    Function optionsPageLeave
      ${NSD_GetState} $Checkbox_DesktopShortcut_HWND $0
      ${If} $0 == ${BST_CHECKED}
        StrCpy $Option_DesktopShortcut "1"
      ${Else}
        StrCpy $Option_DesktopShortcut "0"
      ${EndIf}

      ${NSD_GetState} $Checkbox_AutoStart_HWND $0
      ${If} $0 == ${BST_CHECKED}
        StrCpy $Option_AutoStartOnBoot "1"
      ${Else}
        StrCpy $Option_AutoStartOnBoot "0"
      ${EndIf}
    FunctionEnd
  !endif
!macroend

!macro customInit
  # 預設勾選桌面捷徑與開機自啟動
  StrCpy $Option_DesktopShortcut "1"
  StrCpy $Option_AutoStartOnBoot "1"

  # 安裝前自動關閉目前正在運行的應用程式，避免檔案鎖定造成安裝錯誤
  nsProcess::_KillProcess /NOUNLOAD "${APP_EXECUTABLE_FILENAME}"
  Pop $0
  nsProcess::_KillProcess /NOUNLOAD "NvidiaGateway.exe"
  Pop $0
  nsProcess::_KillProcess /NOUNLOAD "nvidia-gateway-app.exe"
  Pop $0
  nsProcess::_Unload

  ExecWait 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /T'
  ExecWait 'taskkill /F /IM NvidiaGateway.exe /T'
  ExecWait 'taskkill /F /IM nvidia-gateway-app.exe /T'
  Sleep 500
!macroend

!macro customUnInit
  # 反安裝前自動關閉目前正在運行的應用程式
  nsProcess::_KillProcess /NOUNLOAD "${APP_EXECUTABLE_FILENAME}"
  Pop $0
  nsProcess::_KillProcess /NOUNLOAD "NvidiaGateway.exe"
  Pop $0
  nsProcess::_KillProcess /NOUNLOAD "nvidia-gateway-app.exe"
  Pop $0
  nsProcess::_Unload

  ExecWait 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /T'
  ExecWait 'taskkill /F /IM NvidiaGateway.exe /T'
  ExecWait 'taskkill /F /IM nvidia-gateway-app.exe /T'
  Sleep 500
!macroend

!ifndef BUILD_UNINSTALLER
  !macro customPageAfterChangeDir
    Page custom optionsPageCreate optionsPageLeave
  !macroend

  !macro customFinishPage
    !ifndef HIDE_RUN_AFTER_FINISH
      Function StartApp
        # 先隱藏安裝精靈視窗，避免按下「完成」後視窗停留在畫面上造成卡頓感
        HideWindow

        ${if} ${isUpdated}
          StrCpy $1 "--updated"
        ${else}
          StrCpy $1 ""
        ${endif}

        # 直接啟動主執行檔而非 .lnk 捷徑，避免 Shell 捷徑解析與額外延遲
        StrCpy $2 "$appExe"
        ${if} $2 == ""
          StrCpy $2 "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        ${endif}

        SetOutPath "$INSTDIR"

        ${IfNot} ${UAC_IsAdmin}
          # 一般使用者權限安裝（Per-User）：直接 CreateProcess 啟動，避開 StdUtils::ExecShellAsUser 的 COM/explorer 延遲
          ${if} $1 != ""
            Exec '"$2" $1'
          ${else}
            Exec '"$2"'
          ${endif}
        ${ElseIf} ${UAC_IsInnerInstance}
          # 透過安裝精靈 UAC 提升（All Users）：交由外層一般使用者進程啟動，兼顧降權與啟動速度
          !insertmacro UAC_AsUser_ExecShell "open" "$2" "$1" "$INSTDIR" SW_SHOWNORMAL
        ${Else}
          # 手動以系統管理員身分執行安裝檔時，才回退使用 StdUtils 降權啟動
          ${StdUtils.ExecShellAsUser} $0 "$2" "open" "$1"
        ${EndIf}
      FunctionEnd

      !define MUI_FINISHPAGE_RUN
      !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
    !endif
    !insertmacro MUI_PAGE_FINISH
  !macroend
!endif

!macro customInstall
  # 處理桌面捷徑設定
  ${If} $Option_DesktopShortcut == "1"
    CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  ${Else}
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$DESKTOP\${PRODUCT_FILENAME}.lnk"
    Delete "$DESKTOP\NVIDIA NIM Gateway.lnk"
  ${EndIf}
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'

  # 先清除舊版寫入的重複開機啟動機碼，統一改由 APP_ID 單一機碼管理
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCT_FILENAME}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "nvidia-gateway-app"

  # 處理開機自動啟動 (登入註冊表) 設定
  ${If} $Option_AutoStartOnBoot == "1"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}" '"$appExe" --hidden'
  ${Else}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
  ${EndIf}
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCT_FILENAME}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "nvidia-gateway-app"
  Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  Delete "$DESKTOP\${PRODUCT_FILENAME}.lnk"
  Delete "$DESKTOP\NVIDIA NIM Gateway.lnk"
!macroend
