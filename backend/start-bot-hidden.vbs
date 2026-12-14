' Runs start-bot.cmd without a console window (used by the Windows Scheduled Task).
Set shell = CreateObject("WScript.Shell")
folder = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
shell.Run """" & folder & "\start-bot.cmd""", 0, False
