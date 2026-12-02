# Undo the manual USBPcap install (run as admin)
$usbClass = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{36FC9E60-C465-11CF-8056-444553540000}'
$filters = @((Get-ItemProperty -LiteralPath $usbClass -ErrorAction Stop).UpperFilters)
if ($filters -contains 'USBPcap') {
  [string[]]$remaining = @($filters | Where-Object { $_ -ne 'USBPcap' })
  if ($remaining.Count -gt 0) {
    Set-ItemProperty -LiteralPath $usbClass -Name UpperFilters -Value $remaining -ErrorAction Stop
  } else {
    Remove-ItemProperty -LiteralPath $usbClass -Name UpperFilters -ErrorAction Stop
  }
}
sc.exe delete USBPcap
Remove-Item C:\Windows\System32\drivers\USBPcap.sys -ErrorAction SilentlyContinue
"USBPcap removed; reboot to finish."
