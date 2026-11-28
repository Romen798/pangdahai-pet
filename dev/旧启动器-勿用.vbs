Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
exe = appDir & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(exe) Then
  MsgBox "Electron not found. Reinstall dependencies first.", 16, "Desktop Pet"
  WScript.Quit 1
End If

sh.CurrentDirectory = appDir
sh.Run """" & exe & """ """ & appDir & """", 0, False
