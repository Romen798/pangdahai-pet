' Thin wrapper. The real launcher is start.vbs in the same folder.
' Kept ASCII-only so file encoding never matters.

Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
target = here & "\start.vbs"

If Not fso.FileExists(target) Then
  MsgBox "start.vbs not found next to this file.", 16, "Desktop Pet"
  WScript.Quit 1
End If

CreateObject("WScript.Shell").Run """" & target & """", 1, False
