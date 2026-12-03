Attribute VB_Name = "BreenSchoolMealsMacros"
' =============================================================================
' Breen Cafe - School Meals Management Excel Automation Module
' Compatible with Microsoft Excel (Windows & macOS)
' SECURITY: This module NEVER connects to Supabase or embeds API keys/secrets.
'           Export CSVs here and upload via the authenticated Breen Cafe app.
' =============================================================================

Option Explicit

Public Sub ValidateAllRecords()
    Application.ScreenUpdating = False
    Application.CalculateFull
    HighlightDuplicateRecords
    HighlightMissingInformation
    RefreshSummaryStatistics
    Application.ScreenUpdating = True
    MsgBox "Validation complete. Check 'Validation and Summary' for totals.", vbInformation, "Breen Cafe"
End Sub

Public Sub HighlightDuplicateRecords()
    HighlightByStatus "Students", 16, "DUPLICATE", RGB(255, 224, 178)
    HighlightByStatus "Teachers and Staff", 15, "DUPLICATE", RGB(255, 224, 178)
End Sub

Public Sub HighlightMissingInformation()
    HighlightByStatus "Students", 16, "MISSING REQUIRED", RGB(255, 205, 210)
    HighlightByStatus "Teachers and Staff", 15, "MISSING REQUIRED", RGB(255, 205, 210)
End Sub

Private Sub HighlightByStatus(ByVal sheetName As String, ByVal statusCol As Long, ByVal targetStatus As String, ByVal fillColor As Long)
    Dim ws As Worksheet
    Dim lastRow As Long, r As Long
    Set ws = ThisWorkbook.Worksheets(sheetName)
    lastRow = ws.Cells(ws.Rows.Count, 2).End(xlUp).Row
    For r = 2 To lastRow
        If CStr(ws.Cells(r, statusCol).Value) = targetStatus Then
            ws.Range(ws.Cells(r, 1), ws.Cells(r, statusCol)).Interior.Color = fillColor
        ElseIf CStr(ws.Cells(r, statusCol).Value) = "READY" Then
            ws.Range(ws.Cells(r, 1), ws.Cells(r, statusCol)).Interior.ColorIndex = xlNone
        End If
    Next r
End Sub

Public Sub ClearSampleData()
    If MsgBox("Clear sample rows (rows 2-3) on Students and Teachers and Staff?", vbYesNo + vbQuestion, "Breen Cafe") = vbNo Then Exit Sub
    ClearInputRange ThisWorkbook.Worksheets("Students"), 2, 3, 13
    ClearInputRange ThisWorkbook.Worksheets("Teachers and Staff"), 2, 3, 12
    RefreshSummaryStatistics
    MsgBox "Sample rows cleared. Formulas remain intact.", vbInformation, "Breen Cafe"
End Sub

Private Sub ClearInputRange(ByVal ws As Worksheet, ByVal startRow As Long, ByVal endRow As Long, ByVal maxCol As Long)
    Dim r As Long, c As Long
    For r = startRow To endRow
        For c = 1 To maxCol
            If Not ws.Cells(r, c).HasFormula Then ws.Cells(r, c).ClearContents
        Next c
    Next r
End Sub

Public Sub RefreshSummaryStatistics()
    Application.CalculateFull
    ThisWorkbook.Worksheets("Validation and Summary").Activate
End Sub

Public Sub PrepareRecordsForImport()
    ValidateAllRecords
    Dim readyCount As Long
    readyCount = CLng(ThisWorkbook.Worksheets("Validation and Summary").Range("B13").Value)
    MsgBox readyCount & " records are READY for import. Use Export CSV buttons or upload this workbook directly in Breen Cafe > Bulk Import.", vbInformation, "Breen Cafe"
End Sub

Public Sub ExportStudentRecordsToCSV()
    ExportSheetToCSV "Students", 13, 16, "READY", "breen_students_import.csv"
End Sub

Public Sub ExportTeacherRecordsToCSV()
    ExportSheetToCSV "Teachers and Staff", 12, 15, "READY", "breen_staff_import.csv"
End Sub

Public Sub ExportAllValidRecordsToCSV()
    ExportStudentRecordsToCSV
    ExportTeacherRecordsToCSV
End Sub

Private Sub ExportSheetToCSV(ByVal sheetName As String, ByVal exportCols As Long, ByVal statusCol As Long, ByVal filterStatus As String, ByVal defaultName As String)
    Dim ws As Worksheet
    Dim fPath As Variant
    Dim fNum As Integer
    Dim lastRow As Long, r As Long, c As Long
    Dim lineText As String, valStr As String

    Set ws = ThisWorkbook.Worksheets(sheetName)
    fPath = Application.GetSaveAsFilename(InitialFileName:=defaultName, FileFilter:="CSV Files (*.csv), *.csv")
    If VarType(fPath) = vbBoolean Then Exit Sub

    fNum = FreeFile
    Open CStr(fPath) For Output As #fNum

    lastRow = ws.Cells(ws.Rows.Count, 2).End(xlUp).Row
    For r = 1 To lastRow
        If r = 1 Or CStr(ws.Cells(r, statusCol).Value) = filterStatus Then
            lineText = ""
            For c = 1 To exportCols
                valStr = Replace(CStr(ws.Cells(r, c).Text), """", """""")
                If InStr(valStr, ",") > 0 Or InStr(valStr, """") > 0 Then valStr = """" & valStr & """"
                lineText = lineText & IIf(c > 1, ",", "") & valStr
            Next c
            Print #fNum, lineText
        End If
    Next r

    Close #fNum
    MsgBox "Exported valid records to: " & CStr(fPath), vbInformation, "Breen Cafe"
End Sub

Public Sub GenerateImportReadyReport()
    ValidateAllRecords
    ThisWorkbook.Worksheets("Validation and Summary").PrintPreview
End Sub
