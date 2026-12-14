' Opens the web UI in its own window, like an app (desktop shortcut
' "AI Job Hunter"). Starts the bot first when it is not running.
' Chrome is used with the normal profile, so the extension (which
' hands the UI its token and fills Workday tabs) works in the window.
Option Explicit

Const APP_URL = "http://127.0.0.1:4317"

Dim shell, fso, folder
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)

Function BotRunning()
  Dim processes, p
  BotRunning = False
  Set processes = GetObject("winmgmts:\\.\root\cimv2").ExecQuery("SELECT CommandLine FROM Win32_Process WHERE Name = 'node.exe'")
  For Each p In processes
    If Not IsNull(p.CommandLine) Then
      If InStr(1, p.CommandLine, "testBot.ts", vbTextCompare) > 0 Then BotRunning = True
    End If
  Next
End Function

Function ServerUp()
  Dim http
  ServerUp = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP")
  http.setTimeouts 1000, 1000, 1000, 1000
  http.Open "GET", APP_URL & "/", False
  http.Send
  If Err.Number = 0 Then ServerUp = (http.Status = 200)
  On Error GoTo 0
End Function

If Not BotRunning() Then
  shell.Run """" & folder & "\start-bot-hidden.vbs""", 0, False
End If

' The bot needs a few seconds before its server answers
Dim waited
waited = 0
Do While Not ServerUp() And waited < 45
  WScript.Sleep 1000
  waited = waited + 1
Loop

If waited >= 45 Then
  MsgBox "The bot did not start. See backend\logs\bot.log.", vbExclamation, "AI Job Hunter"
  WScript.Quit 1
End If

' Chrome (with the extension), else Edge
' The app key from .env, passed once in the link's #part (never sent
' over the network): the page saves it and gives it to the extension
Function AppKey()
  Dim file, line
  AppKey = ""
  If Not fso.FileExists(folder & "\.env") Then Exit Function
  Set file = fso.OpenTextFile(folder & "\.env", 1)
  Do Until file.AtEndOfStream
    line = Trim(file.ReadLine)
    If Left(line, 16) = "EXTENSION_TOKEN=" Then AppKey = Replace(Mid(line, 17), """", "")
  Loop
  file.Close
End Function

Dim url
url = APP_URL & "/"
If AppKey() <> "" Then url = url & "#key=" & AppKey()

Dim browser, candidates, c
candidates = Array( _
  shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%LocalAppData%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe")
browser = ""
For Each c In candidates
  If browser = "" And fso.FileExists(c) Then browser = c
Next

If browser = "" Then
  shell.Run url
Else
  shell.Run """" & browser & """ --app=" & url & " --window-size=1280,860", 1, False
End If
