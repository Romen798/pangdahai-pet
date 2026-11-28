' Desktop pet launcher (ASCII only on purpose: no encoding issues)
' Starts the app from local disk. Chromium cannot run from a network path.

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

share = "\\192.168.1.29\Share"
root = ""

' 1) prefer the folder this script lives in
here = fso.GetParentFolderName(WScript.ScriptFullName)
If fso.FileExists(here & "\app\main.js") Then
  root = here
End If

' 2) otherwise scan the share, so a folder rename does not break the launcher
If root = "" Then
  If fso.FolderExists(share) Then
    For Each fld In fso.GetFolder(share).SubFolders
      If fso.FileExists(fld.Path & "\app\main.js") Then
        root = fld.Path
        Exit For
      End If
    Next
  End If
End If

If root = "" Then
  MsgBox "Cannot find the pet project under " & share & vbCrLf & _
         "Check the network share or the machine 192.168.1.29.", 16, "Desktop Pet"
  WScript.Quit 1
End If

If Not fso.FileExists(root & "\runtime\electron.exe") Then
  MsgBox "runtime folder is missing under " & root, 16, "Desktop Pet"
  WScript.Quit 1
End If

dst = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\DshPet"

' mirror source and runtime to local disk (incremental, silent)
sh.Run "robocopy """ & root & "\app"" """ & dst & "\app"" /MIR /NFL /NDL /NJH /NJS /NP", 0, True
sh.Run "robocopy """ & root & "\runtime"" """ & dst & "\runtime"" /MIR /NFL /NDL /NJH /NJS /NP", 0, True

sh.Run """" & dst & "\runtime\electron.exe"" """ & dst & "\app""", 1, False
