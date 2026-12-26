<#
.SYNOPSIS
  Native dark WPF installer window for Atelier for foobar2000.
  Dot-sourced by Install.ps1 when launched with -Gui (e.g. via double-clicking Install.cmd).
  Compatible with Windows PowerShell 5.1 (.NET Framework 4.x) and PowerShell 7+.
#>

function Enable-AtelierDarkTitleBar {
    param([Parameter(Mandatory = $true)][System.Windows.Window]$Window)

    try {
        if (-not ('AtelierInstallerDwm' -as [type])) {
            Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class AtelierInstallerDwm
{
    [DllImport("dwmapi.dll", PreserveSig = true)]
    public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
}
"@ -ErrorAction Stop
        }

        $helper = New-Object System.Windows.Interop.WindowInteropHelper($Window)
        $hwnd = $helper.Handle
        if ($hwnd -ne [IntPtr]::Zero) {
            $useDark = 1
            # 20 = DWMWA_USE_IMMERSIVE_DARK_MODE (Windows 10 20H1+ / Windows 11)
            $hr = [AtelierInstallerDwm]::DwmSetWindowAttribute($hwnd, 20, [ref]$useDark, 4)
            if ($hr -ne 0) {
                # 19 = Fallback attribute ID for older Windows 10 builds (1809/1903/1909)
                $null = [AtelierInstallerDwm]::DwmSetWindowAttribute($hwnd, 19, [ref]$useDark, 4)
            }
        }
    } catch {
        Write-Verbose ("Dark title bar unavailable: {0}" -f $_.Exception.Message)
    }
}

function Show-AtelierInstallerGui {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$InstallScriptPath,
        [Parameter(Mandatory = $true)][string]$RootDir,
        [switch]$UsePrebuilt
    )

    Add-Type -AssemblyName PresentationFramework
    Add-Type -AssemblyName PresentationCore
    Add-Type -AssemblyName WindowsBase

    $version = Get-AtelierVersion -BaseDir $RootDir
    $versionLabel = 'Release'
    if (-not [string]::IsNullOrWhiteSpace($version)) {
        $versionLabel = "v$version"
    }

    $xamlString = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Atelier for foobar2000 &#x2014; Installer"
        Width="552"
        MinHeight="460"
        SizeToContent="Height"
        ResizeMode="CanMinimize"
        WindowStartupLocation="CenterScreen"
        Background="#0E0E11"
        Foreground="#F4F4F5"
        FontFamily="Segoe UI"
        UseLayoutRounding="True"
        SnapsToDevicePixels="True"
        TextOptions.TextFormattingMode="Display">
    <Window.Resources>
        <SolidColorBrush x:Key="BgBrush" Color="#0E0E11"/>
        <SolidColorBrush x:Key="CardBrush" Color="#15151A"/>
        <SolidColorBrush x:Key="InputBrush" Color="#101014"/>
        <SolidColorBrush x:Key="BorderBrushSubtle" Color="#262630"/>
        <SolidColorBrush x:Key="TextPrimary" Color="#F4F4F5"/>
        <SolidColorBrush x:Key="TextMuted" Color="#9A9AA6"/>
        <SolidColorBrush x:Key="AccentBrush" Color="#E4C07A"/>
        <SolidColorBrush x:Key="AccentHoverBrush" Color="#F0D293"/>
        <SolidColorBrush x:Key="AccentPressedBrush" Color="#CFA95F"/>

        <Style x:Key="DarkTextBox" TargetType="TextBox">
            <Setter Property="Background" Value="{StaticResource InputBrush}"/>
            <Setter Property="Foreground" Value="{StaticResource TextPrimary}"/>
            <Setter Property="CaretBrush" Value="{StaticResource TextPrimary}"/>
            <Setter Property="BorderBrush" Value="{StaticResource BorderBrushSubtle}"/>
            <Setter Property="BorderThickness" Value="1"/>
            <Setter Property="Padding" Value="10,7"/>
            <Setter Property="FontSize" Value="12.5"/>
            <Setter Property="VerticalContentAlignment" Value="Center"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="TextBox">
                        <Border x:Name="Bd"
                                Background="{TemplateBinding Background}"
                                BorderBrush="{TemplateBinding BorderBrush}"
                                BorderThickness="{TemplateBinding BorderThickness}"
                                CornerRadius="6">
                            <ScrollViewer x:Name="PART_ContentHost" Margin="0"/>
                        </Border>
                        <ControlTemplate.Triggers>
                            <Trigger Property="IsFocused" Value="True">
                                <Setter TargetName="Bd" Property="BorderBrush" Value="{StaticResource AccentBrush}"/>
                            </Trigger>
                            <Trigger Property="IsEnabled" Value="False">
                                <Setter Property="Opacity" Value="0.55"/>
                            </Trigger>
                        </ControlTemplate.Triggers>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>

        <Style x:Key="PrimaryButton" TargetType="Button">
            <Setter Property="Background" Value="{StaticResource AccentBrush}"/>
            <Setter Property="Foreground" Value="#111114"/>
            <Setter Property="FontWeight" Value="SemiBold"/>
            <Setter Property="FontSize" Value="13"/>
            <Setter Property="Padding" Value="18,9"/>
            <Setter Property="Cursor" Value="Hand"/>
            <Setter Property="BorderThickness" Value="0"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="Button">
                        <Border x:Name="Bd"
                                Background="{TemplateBinding Background}"
                                CornerRadius="6"
                                Padding="{TemplateBinding Padding}">
                            <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
                        </Border>
                        <ControlTemplate.Triggers>
                            <Trigger Property="IsMouseOver" Value="True">
                                <Setter TargetName="Bd" Property="Background" Value="{StaticResource AccentHoverBrush}"/>
                            </Trigger>
                            <Trigger Property="IsPressed" Value="True">
                                <Setter TargetName="Bd" Property="Background" Value="{StaticResource AccentPressedBrush}"/>
                            </Trigger>
                            <Trigger Property="IsEnabled" Value="False">
                                <Setter TargetName="Bd" Property="Background" Value="#25252E"/>
                                <Setter Property="Foreground" Value="#6F6F7B"/>
                                <Setter Property="Cursor" Value="Arrow"/>
                            </Trigger>
                        </ControlTemplate.Triggers>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>

        <Style x:Key="SecondaryButton" TargetType="Button">
            <Setter Property="Background" Value="#1C1C23"/>
            <Setter Property="Foreground" Value="#E4E4E7"/>
            <Setter Property="BorderBrush" Value="#2E2E3A"/>
            <Setter Property="BorderThickness" Value="1"/>
            <Setter Property="FontSize" Value="12.5"/>
            <Setter Property="Padding" Value="12,7"/>
            <Setter Property="Cursor" Value="Hand"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="Button">
                        <Border x:Name="Bd"
                                Background="{TemplateBinding Background}"
                                BorderBrush="{TemplateBinding BorderBrush}"
                                BorderThickness="{TemplateBinding BorderThickness}"
                                CornerRadius="6"
                                Padding="{TemplateBinding Padding}">
                            <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
                        </Border>
                        <ControlTemplate.Triggers>
                            <Trigger Property="IsMouseOver" Value="True">
                                <Setter TargetName="Bd" Property="Background" Value="#25252F"/>
                                <Setter TargetName="Bd" Property="BorderBrush" Value="#3E3E4E"/>
                            </Trigger>
                            <Trigger Property="IsPressed" Value="True">
                                <Setter TargetName="Bd" Property="Background" Value="#18181E"/>
                            </Trigger>
                            <Trigger Property="IsEnabled" Value="False">
                                <Setter Property="Opacity" Value="0.45"/>
                                <Setter Property="Cursor" Value="Arrow"/>
                            </Trigger>
                        </ControlTemplate.Triggers>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>

        <Style x:Key="LinkButton" TargetType="Button">
            <Setter Property="Background" Value="Transparent"/>
            <Setter Property="Foreground" Value="{StaticResource AccentBrush}"/>
            <Setter Property="BorderThickness" Value="0"/>
            <Setter Property="Padding" Value="0"/>
            <Setter Property="FontSize" Value="12"/>
            <Setter Property="Cursor" Value="Hand"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="Button">
                        <TextBlock x:Name="Txt"
                                   Text="{TemplateBinding Content}"
                                   Foreground="{TemplateBinding Foreground}"
                                   FontSize="{TemplateBinding FontSize}"/>
                        <ControlTemplate.Triggers>
                            <Trigger Property="IsMouseOver" Value="True">
                                <Setter TargetName="Txt" Property="TextDecorations" Value="Underline"/>
                                <Setter TargetName="Txt" Property="Foreground" Value="{StaticResource AccentHoverBrush}"/>
                            </Trigger>
                            <Trigger Property="IsEnabled" Value="False">
                                <Setter Property="Opacity" Value="0.45"/>
                                <Setter Property="Cursor" Value="Arrow"/>
                            </Trigger>
                        </ControlTemplate.Triggers>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>

        <Style x:Key="DarkCheckBox" TargetType="CheckBox">
            <Setter Property="Foreground" Value="{StaticResource TextPrimary}"/>
            <Setter Property="FontSize" Value="12.5"/>
            <Setter Property="Cursor" Value="Hand"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="CheckBox">
                        <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
                            <Border x:Name="Box"
                                    Width="16"
                                    Height="16"
                                    CornerRadius="4"
                                    Background="#101014"
                                    BorderBrush="#3A3A47"
                                    BorderThickness="1"
                                    VerticalAlignment="Center">
                                <Path x:Name="CheckMark"
                                      Data="M 3,8 L 6.5,11.5 L 13,4.5"
                                      Stroke="#111114"
                                      StrokeThickness="2"
                                      StrokeStartLineCap="Round"
                                      StrokeEndLineCap="Round"
                                      StrokeLineJoin="Round"
                                      Visibility="Collapsed"/>
                            </Border>
                            <ContentPresenter Margin="9,0,0,0" VerticalAlignment="Center"/>
                        </StackPanel>
                        <ControlTemplate.Triggers>
                            <Trigger Property="IsChecked" Value="True">
                                <Setter TargetName="Box" Property="Background" Value="{StaticResource AccentBrush}"/>
                                <Setter TargetName="Box" Property="BorderBrush" Value="{StaticResource AccentBrush}"/>
                                <Setter TargetName="CheckMark" Property="Visibility" Value="Visible"/>
                            </Trigger>
                            <Trigger Property="IsMouseOver" Value="True">
                                <Setter TargetName="Box" Property="BorderBrush" Value="{StaticResource AccentHoverBrush}"/>
                            </Trigger>
                            <Trigger Property="IsEnabled" Value="False">
                                <Setter Property="Opacity" Value="0.45"/>
                                <Setter Property="Cursor" Value="Arrow"/>
                            </Trigger>
                        </ControlTemplate.Triggers>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>

        <Style x:Key="DarkProgressBar" TargetType="ProgressBar">
            <Setter Property="Height" Value="5"/>
            <Setter Property="Background" Value="#202028"/>
            <Setter Property="Foreground" Value="{StaticResource AccentBrush}"/>
            <Setter Property="BorderThickness" Value="0"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="ProgressBar">
                        <Grid>
                            <Border x:Name="PART_Track" Background="{TemplateBinding Background}" CornerRadius="2.5"/>
                            <Border x:Name="PART_Indicator"
                                    Background="{TemplateBinding Foreground}"
                                    CornerRadius="2.5"
                                    HorizontalAlignment="Left"/>
                        </Grid>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>
    </Window.Resources>

    <Grid Margin="24,20,24,20">
        <Grid.RowDefinitions>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="Auto"/>
        </Grid.RowDefinitions>

        <!-- Header -->
        <Grid Grid.Row="0" Margin="0,0,0,18">
            <Grid.ColumnDefinitions>
                <ColumnDefinition Width="*"/>
                <ColumnDefinition Width="Auto"/>
            </Grid.ColumnDefinitions>
            <StackPanel Grid.Column="0">
                <TextBlock Text="Atelier for foobar2000"
                           FontSize="20"
                           FontWeight="SemiBold"
                           Foreground="#FAFAFA"/>
                <TextBlock Text="Dark-cinema matte WebView2 interface installer"
                           FontSize="12"
                           Foreground="{StaticResource TextMuted}"
                           Margin="0,3,0,0"/>
            </StackPanel>
            <Border Grid.Column="1"
                    Background="#1B1B22"
                    BorderBrush="#2C2C38"
                    BorderThickness="1"
                    CornerRadius="10"
                    Padding="10,4"
                    VerticalAlignment="Center">
                <TextBlock x:Name="VersionBadge"
                           Text="v1.8.0"
                           FontSize="11.5"
                           FontWeight="SemiBold"
                           Foreground="{StaticResource AccentBrush}"/>
            </Border>
        </Grid>

        <!-- Target foobar2000 Destination -->
        <StackPanel Grid.Row="1" Margin="0,0,0,14">
            <TextBlock Text="foobar2000 Destination"
                       FontSize="12"
                       FontWeight="SemiBold"
                       Foreground="#D4D4DC"
                       Margin="0,0,0,6"/>
            <Grid>
                <Grid.ColumnDefinitions>
                    <ColumnDefinition Width="*"/>
                    <ColumnDefinition Width="Auto"/>
                    <ColumnDefinition Width="Auto"/>
                </Grid.ColumnDefinitions>
                <TextBox x:Name="TargetPathBox"
                         Grid.Column="0"
                         Style="{StaticResource DarkTextBox}"
                         Margin="0,0,8,0"/>
                <Button x:Name="BrowseExeButton"
                        Grid.Column="1"
                        Content="Browse..."
                        ToolTip="Select foobar2000.exe (resolves its folder automatically)"
                        Style="{StaticResource SecondaryButton}"
                        Margin="0,0,6,0"/>
                <Button x:Name="BrowseFolderButton"
                        Grid.Column="2"
                        Content="Folder..."
                        ToolTip="Select a foobar2000 portable or profile folder directly"
                        Style="{StaticResource SecondaryButton}"/>
            </Grid>
        </StackPanel>

        <!-- Real-time Status Panel -->
        <Border Grid.Row="2"
                Background="{StaticResource CardBrush}"
                BorderBrush="{StaticResource BorderBrushSubtle}"
                BorderThickness="1"
                CornerRadius="8"
                Padding="14,11"
                Margin="0,0,0,14">
            <StackPanel>
                <Grid>
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="128"/>
                        <ColumnDefinition Width="*"/>
                    </Grid.ColumnDefinitions>
                    <Grid.RowDefinitions>
                        <RowDefinition Height="Auto"/>
                        <RowDefinition Height="Auto"/>
                        <RowDefinition Height="Auto"/>
                    </Grid.RowDefinitions>

                    <TextBlock Grid.Row="0" Grid.Column="0" Text="Installation" FontSize="12" Foreground="{StaticResource TextMuted}" Margin="0,0,0,5"/>
                    <TextBlock x:Name="StatusInstallType" Grid.Row="0" Grid.Column="1" Text="-" FontSize="12" FontWeight="SemiBold" Foreground="#F4F4F5" Margin="0,0,0,5" TextTrimming="CharacterEllipsis"/>

                    <TextBlock Grid.Row="1" Grid.Column="0" Text="foo_ui_webview2" FontSize="12" Foreground="{StaticResource TextMuted}" Margin="0,0,0,5"/>
                    <TextBlock x:Name="StatusWebView2" Grid.Row="1" Grid.Column="1" Text="-" FontSize="12" FontWeight="SemiBold" Foreground="#F4F4F5" Margin="0,0,0,5"/>

                    <TextBlock Grid.Row="2" Grid.Column="0" Text="Theme slot" FontSize="12" Foreground="{StaticResource TextMuted}"/>
                    <TextBlock x:Name="StatusThemeSlot" Grid.Row="2" Grid.Column="1" Text="-" FontSize="12" FontWeight="SemiBold" Foreground="#F4F4F5" TextWrapping="Wrap"/>
                </Grid>

                <TextBlock x:Name="StatusWarningText"
                           Visibility="Collapsed"
                           FontSize="11.5"
                           Foreground="#FBBF24"
                           TextWrapping="Wrap"
                           Margin="0,8,0,0"/>
            </StackPanel>
        </Border>

        <!-- foo_ui_webview2 Section -->
        <Border x:Name="WebView2Card"
                Grid.Row="3"
                Background="{StaticResource CardBrush}"
                BorderBrush="{StaticResource BorderBrushSubtle}"
                BorderThickness="1"
                CornerRadius="8"
                Padding="14,11"
                Margin="0,0,0,14">
            <StackPanel>
                <StackPanel x:Name="WebView2MissingPanel">
                    <CheckBox x:Name="DownloadWebView2Check"
                              Content="Download &amp; install latest foo_ui_webview2 from GitHub"
                              IsChecked="True"
                              Style="{StaticResource DarkCheckBox}"/>
                    <StackPanel Orientation="Horizontal" Margin="25,7,0,0">
                        <Button x:Name="UseLocalComponentBtn"
                                Content="Use local .fb2k-component..."
                                Style="{StaticResource LinkButton}"/>
                        <TextBlock x:Name="LocalComponentLabel"
                                   Visibility="Collapsed"
                                   FontSize="11.5"
                                   Foreground="#A1A1AA"
                                   Margin="10,0,0,0"
                                   VerticalAlignment="Center"/>
                        <Button x:Name="ClearLocalComponentBtn"
                                Visibility="Collapsed"
                                Content="Clear"
                                Style="{StaticResource LinkButton}"
                                Margin="8,0,0,0"/>
                    </StackPanel>
                </StackPanel>

                <Grid x:Name="WebView2PresentPanel" Visibility="Collapsed">
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="Auto"/>
                    </Grid.ColumnDefinitions>
                    <TextBlock Grid.Column="0"
                               Text="foo_ui_webview2 is already installed in this profile."
                               FontSize="12"
                               Foreground="#4ADE80"
                               VerticalAlignment="Center"/>
                    <Button x:Name="ReplaceLocalComponentBtn"
                            Grid.Column="1"
                            Content="Use local .fb2k-component..."
                            Style="{StaticResource LinkButton}"
                            VerticalAlignment="Center"/>
                </Grid>
            </StackPanel>
        </Border>

        <!-- Progress & Compact Log -->
        <StackPanel x:Name="ProgressSection" Grid.Row="4" Margin="0,0,0,14">
            <ProgressBar x:Name="InstallProgressBar"
                         Minimum="0"
                         Maximum="100"
                         Value="0"
                         Style="{StaticResource DarkProgressBar}"
                         Margin="0,0,0,8"/>
            <TextBox x:Name="LogTextBox"
                     IsReadOnly="True"
                     Height="78"
                     FontFamily="Consolas"
                     FontSize="11"
                     Background="#0B0B0E"
                     Foreground="#A1A1AA"
                     BorderBrush="#22222B"
                     BorderThickness="1"
                     Padding="8,6"
                     TextWrapping="Wrap"
                     VerticalScrollBarVisibility="Auto"
                     AcceptsReturn="True"
                     Text="Ready. Select your foobar2000 destination and click Install Atelier."/>
        </StackPanel>

        <!-- Completion Summary Banner (shown on success) -->
        <Border x:Name="CompletionCard"
                Grid.Row="5"
                Visibility="Collapsed"
                Background="#112018"
                BorderBrush="#234B34"
                BorderThickness="1"
                CornerRadius="8"
                Padding="14,12"
                Margin="0,0,0,14">
            <StackPanel>
                <TextBlock x:Name="CompletionTitle"
                           Text="Atelier installed successfully"
                           FontSize="13.5"
                           FontWeight="SemiBold"
                           Foreground="#4ADE80"/>
                <TextBlock x:Name="CompletionPathText"
                           FontSize="11.5"
                           Foreground="#A7F3D0"
                           Margin="0,3,0,8"
                           TextWrapping="Wrap"/>
                <TextBlock x:Name="CompletionStepText"
                           FontSize="12"
                           Foreground="#E4E4E7"
                           TextWrapping="Wrap"
                           LineHeight="18"/>
            </StackPanel>
        </Border>

        <!-- Error Banner (shown on failure) -->
        <Border x:Name="ErrorCard"
                Grid.Row="5"
                Visibility="Collapsed"
                Background="#231214"
                BorderBrush="#5B2329"
                BorderThickness="1"
                CornerRadius="8"
                Padding="14,10"
                Margin="0,0,0,14">
            <TextBlock x:Name="ErrorCardText"
                       FontSize="12"
                       Foreground="#FCA5A5"
                       TextWrapping="Wrap"/>
        </Border>

        <!-- Footer Actions -->
        <Grid Grid.Row="6">
            <Grid.ColumnDefinitions>
                <ColumnDefinition Width="*"/>
                <ColumnDefinition Width="Auto"/>
                <ColumnDefinition Width="Auto"/>
            </Grid.ColumnDefinitions>

            <TextBlock x:Name="FooterHint"
                       Grid.Column="0"
                       Text="100% atomic swap &#x00B7; preserves existing themes"
                       FontSize="11"
                       Foreground="#71717A"
                       VerticalAlignment="Center"/>

            <Button x:Name="CloseButton"
                    Grid.Column="1"
                    Content="Close"
                    Style="{StaticResource SecondaryButton}"
                    MinWidth="84"
                    Margin="0,0,8,0"/>

            <Button x:Name="InstallButton"
                    Grid.Column="2"
                    Content="Install Atelier"
                    Style="{StaticResource PrimaryButton}"
                    MinWidth="136"/>

            <Button x:Name="LaunchButton"
                    Grid.Column="2"
                    Visibility="Collapsed"
                    Content="Launch foobar2000"
                    Style="{StaticResource PrimaryButton}"
                    MinWidth="150"/>
        </Grid>
    </Grid>
</Window>
'@

    $xmlReader = New-Object System.Xml.XmlNodeReader ([xml]$xamlString)
    $window = [Windows.Markup.XamlReader]::Load($xmlReader)

    # Control references
    $versionBadge = $window.FindName('VersionBadge')
    $targetPathBox = $window.FindName('TargetPathBox')
    $browseExeButton = $window.FindName('BrowseExeButton')
    $browseFolderButton = $window.FindName('BrowseFolderButton')

    $statusInstallType = $window.FindName('StatusInstallType')
    $statusWebView2 = $window.FindName('StatusWebView2')
    $statusThemeSlot = $window.FindName('StatusThemeSlot')
    $statusWarningText = $window.FindName('StatusWarningText')

    $webView2MissingPanel = $window.FindName('WebView2MissingPanel')
    $webView2PresentPanel = $window.FindName('WebView2PresentPanel')
    $downloadWebView2Check = $window.FindName('DownloadWebView2Check')
    $useLocalComponentBtn = $window.FindName('UseLocalComponentBtn')
    $replaceLocalComponentBtn = $window.FindName('ReplaceLocalComponentBtn')
    $localComponentLabel = $window.FindName('LocalComponentLabel')
    $clearLocalComponentBtn = $window.FindName('ClearLocalComponentBtn')

    $installProgressBar = $window.FindName('InstallProgressBar')
    $logTextBox = $window.FindName('LogTextBox')

    $completionCard = $window.FindName('CompletionCard')
    $completionTitle = $window.FindName('CompletionTitle')
    $completionPathText = $window.FindName('CompletionPathText')
    $completionStepText = $window.FindName('CompletionStepText')

    $errorCard = $window.FindName('ErrorCard')
    $errorCardText = $window.FindName('ErrorCardText')

    $closeButton = $window.FindName('CloseButton')
    $installButton = $window.FindName('InstallButton')
    $launchButton = $window.FindName('LaunchButton')

    $versionBadge.Text = $versionLabel

    # Mutable UI state
    $state = [hashtable]::Synchronized(@{
        SelectedLocalComponent = ''
        SelectedFoobarDir      = ''
        LastInspection         = $null
        IsInstalling           = $false
        LaunchExePath          = $null
        WorkerPowerShell       = $null
        WorkerRunspace         = $null
        WorkerAsyncResult      = $null
        LogQueue               = $null
        PollTimer              = $null
        PathDebounceTimer      = $null
        SuppressPathChanged    = $false
    })

    $brushPrimary = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString('#F4F4F5'))
    $brushGreen = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString('#4ADE80'))
    $brushAmber = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString('#FBBF24'))
    $brushRed = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString('#F87171'))
    $brushInfo = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString('#93C5FD'))

    $appendLog = {
        param([string]$Line)
        if ([string]::IsNullOrWhiteSpace($Line)) { return }
        if ([string]::IsNullOrWhiteSpace($logTextBox.Text)) {
            $logTextBox.Text = $Line
        } else {
            $logTextBox.AppendText([Environment]::NewLine + $Line)
        }
        $logTextBox.ScrollToEnd()
    }

    $updateLocalComponentUi = {
        $hasLocal = -not [string]::IsNullOrWhiteSpace($state.SelectedLocalComponent)
        if ($hasLocal) {
            $leaf = Split-Path -Leaf $state.SelectedLocalComponent
            $downloadWebView2Check.Content = 'Install selected local foo_ui_webview2 (.fb2k-component)'
            $localComponentLabel.Text = "File: $leaf"
            $localComponentLabel.Visibility = [System.Windows.Visibility]::Visible
            $clearLocalComponentBtn.Visibility = [System.Windows.Visibility]::Visible
            $downloadWebView2Check.IsChecked = $true
            $webView2MissingPanel.Visibility = [System.Windows.Visibility]::Visible
            $webView2PresentPanel.Visibility = [System.Windows.Visibility]::Collapsed
        } else {
            $downloadWebView2Check.Content = 'Download & install latest foo_ui_webview2 from GitHub'
            $localComponentLabel.Text = ''
            $localComponentLabel.Visibility = [System.Windows.Visibility]::Collapsed
            $clearLocalComponentBtn.Visibility = [System.Windows.Visibility]::Collapsed
        }
    }

    $refreshStatus = {
        if ($state.IsInstalling) { return }

        $completionCard.Visibility = [System.Windows.Visibility]::Collapsed
        $errorCard.Visibility = [System.Windows.Visibility]::Collapsed
        $launchButton.Visibility = [System.Windows.Visibility]::Collapsed
        $installButton.Visibility = [System.Windows.Visibility]::Visible

        $rawPath = $targetPathBox.Text.Trim().Trim('"')
        $info = Inspect-FoobarTarget -InputPath $rawPath -FoobarDirHint $state.SelectedFoobarDir
        $state.LastInspection = $info

        if (-not $info.IsValid) {
            $statusInstallType.Text = 'Not detected'
            $statusInstallType.Foreground = $brushAmber
            $statusWebView2.Text = ([string][char]0x2014)
            $statusWebView2.Foreground = $brushPrimary
            $statusThemeSlot.Text = ([string][char]0x2014)
            $statusThemeSlot.Foreground = $brushPrimary

            $statusWarningText.Text = $info.ErrorMessage
            $statusWarningText.Foreground = $brushAmber
            $statusWarningText.Visibility = [System.Windows.Visibility]::Visible

            $installButton.IsEnabled = $false
            return
        }

        $archSuffix = ''
        if ($info.Architecture -eq 'x64') {
            $archSuffix = ' (x64)'
        } elseif ($info.Architecture -eq 'x86') {
            $archSuffix = ' (32-bit x86)'
        }
        $statusInstallType.Text = ($info.InstallType + $archSuffix)
        if ($info.Architecture -eq 'x86') {
            $statusInstallType.Foreground = $brushRed
        } else {
            $statusInstallType.Foreground = $brushInfo
        }

        $hasLocalComp = -not [string]::IsNullOrWhiteSpace($state.SelectedLocalComponent)
        if ($info.WebView2Installed) {
            $statusWebView2.Text = 'Installed'
            $statusWebView2.Foreground = $brushGreen
            if (-not $hasLocalComp) {
                $webView2MissingPanel.Visibility = [System.Windows.Visibility]::Collapsed
                $webView2PresentPanel.Visibility = [System.Windows.Visibility]::Visible
            }
        } else {
            $statusWebView2.Text = 'Not detected (will install)'
            $statusWebView2.Foreground = $brushAmber
            $webView2MissingPanel.Visibility = [System.Windows.Visibility]::Visible
            $webView2PresentPanel.Visibility = [System.Windows.Visibility]::Collapsed
        }

        if ($info.ThemeSlot -eq 'default') {
            $emDash = [string][char]0x2014
            $statusThemeSlot.Text = "default (fresh setup $emDash opens directly into Atelier)"
            $statusThemeSlot.Foreground = $brushGreen
        } else {
            $statusThemeSlot.Text = 'atelier (existing default theme will be preserved)'
            $statusThemeSlot.Foreground = $brushInfo
        }

        $willInstallComponent = $hasLocalComp -or ((-not $info.WebView2Installed) -and ($downloadWebView2Check.IsChecked -eq $true))
        if (-not $info.WebView2Installed -and (-not $willInstallComponent)) {
            $statusWebView2.Text = 'Not detected (skipped)'
        }

        if ($info.Architecture -eq 'x86' -and $willInstallComponent) {
            $statusWarningText.Text = '32-bit foobar2000 detected. foo_ui_webview2 requires foobar2000 v2.x 64-bit (x64).'
            $statusWarningText.Foreground = $brushRed
            $statusWarningText.Visibility = [System.Windows.Visibility]::Visible
            $installButton.IsEnabled = $false
        } elseif ($info.IsFoobarRunning -and $willInstallComponent) {
            $statusWarningText.Text = 'foobar2000 is currently running. Close foobar2000 before installing foo_ui_webview2.'
            $statusWarningText.Foreground = $brushAmber
            $statusWarningText.Visibility = [System.Windows.Visibility]::Visible
            $installButton.IsEnabled = $true
        } else {
            $statusWarningText.Visibility = [System.Windows.Visibility]::Collapsed
            $installButton.IsEnabled = $true
        }
    }

    $pickLocalComponent = {
        $dlg = New-Object Microsoft.Win32.OpenFileDialog
        $dlg.Title = 'Select foo_ui_webview2 (.fb2k-component)'
        $dlg.Filter = 'foobar2000 Component (*.fb2k-component)|*.fb2k-component'
        $dlg.CheckFileExists = $true
        $dlg.Multiselect = $false
        if ($env:USERPROFILE) {
            $dlDir = Join-Path $env:USERPROFILE 'Downloads'
            if (Test-Path -LiteralPath $dlDir -PathType Container) {
                $dlg.InitialDirectory = $dlDir
            }
        }
        if ($dlg.ShowDialog($window) -eq $true) {
            $state.SelectedLocalComponent = $dlg.FileName
            & $updateLocalComponentUi
            & $refreshStatus
        }
    }

    $window.Add_SourceInitialized({
        Enable-AtelierDarkTitleBar -Window $window
    })

    # Pre-fill standard %APPDATA%\foobar2000-v2 if detected
    $detectedStandard = Get-DetectedStandardProfile
    if ($detectedStandard) {
        $targetPathBox.Text = $detectedStandard
    }

    $pathDebounceTimer = New-Object System.Windows.Threading.DispatcherTimer
    $pathDebounceTimer.Interval = [TimeSpan]::FromMilliseconds(200)
    $pathDebounceTimer.Add_Tick({
        $pathDebounceTimer.Stop()
        & $refreshStatus
    })
    $state.PathDebounceTimer = $pathDebounceTimer

    $targetPathBox.Add_TextChanged({
        if ($state.SuppressPathChanged) { return }
        $state.SelectedFoobarDir = ''
        $pathDebounceTimer.Stop()
        $pathDebounceTimer.Start()
    })

    $downloadWebView2Check.Add_Checked({ & $refreshStatus })
    $downloadWebView2Check.Add_Unchecked({ & $refreshStatus })

    $browseExeButton.Add_Click({
        $dlg = New-Object Microsoft.Win32.OpenFileDialog
        $dlg.Title = 'Locate foobar2000.exe'
        $dlg.Filter = 'foobar2000.exe|foobar2000.exe'
        $dlg.CheckFileExists = $true
        $dlg.Multiselect = $false

        $currentPath = $targetPathBox.Text.Trim().Trim('"')
        if (-not [string]::IsNullOrWhiteSpace($currentPath) -and (Test-Path -LiteralPath $currentPath -PathType Container)) {
            $dlg.InitialDirectory = $currentPath
        } elseif ($env:ProgramFiles -and (Test-Path -LiteralPath (Join-Path $env:ProgramFiles 'foobar2000') -PathType Container)) {
            $dlg.InitialDirectory = (Join-Path $env:ProgramFiles 'foobar2000')
        }

        if ($dlg.ShowDialog($window) -eq $true) {
            $parentDir = Split-Path -Parent $dlg.FileName
            $isPortable = (Test-Path -LiteralPath (Join-Path $parentDir 'portable_mode_enabled')) -or
                          (Test-Path -LiteralPath (Join-Path $parentDir 'profile') -PathType Container)
            $state.SuppressPathChanged = $true
            try {
                if ($isPortable) {
                    $targetPathBox.Text = $parentDir
                    $state.SelectedFoobarDir = $parentDir
                } else {
                    # Standard foobar2000.exe selected: map to standard %APPDATA% profile while retaining exe path
                    $stdProf = Get-DetectedStandardProfile
                    if ($stdProf) {
                        $targetPathBox.Text = $stdProf
                        $state.SelectedFoobarDir = $parentDir
                    } else {
                        $targetPathBox.Text = $parentDir
                        $state.SelectedFoobarDir = $parentDir
                    }
                }
            } finally {
                $state.SuppressPathChanged = $false
            }
            $pathDebounceTimer.Stop()
            & $refreshStatus
        }
    })

    $browseFolderButton.Add_Click({
        try {
            Add-Type -AssemblyName System.Windows.Forms
            [System.Windows.Forms.Application]::EnableVisualStyles()
            $folderDlg = New-Object System.Windows.Forms.FolderBrowserDialog
            try {
                $folderDlg.Description = 'Select your foobar2000 portable folder or profile folder'
                $folderDlg.ShowNewFolderButton = $false
                $cur = $targetPathBox.Text.Trim().Trim('"')
                if (-not [string]::IsNullOrWhiteSpace($cur) -and (Test-Path -LiteralPath $cur -PathType Container)) {
                    $folderDlg.SelectedPath = $cur
                }
                if (-not ('AtelierWin32Window' -as [type])) {
                    Add-Type -ReferencedAssemblies 'System.Windows.Forms' -TypeDefinition @"
using System;
using System.Windows.Forms;

public sealed class AtelierWin32Window : IWin32Window
{
    private readonly IntPtr _handle;
    public AtelierWin32Window(IntPtr handle) { _handle = handle; }
    public IntPtr Handle { get { return _handle; } }
}
"@ -ErrorAction Stop
                }
                $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($window)).Handle
                $winOwner = New-Object AtelierWin32Window($hwnd)
                if ($folderDlg.ShowDialog($winOwner) -eq [System.Windows.Forms.DialogResult]::OK) {
                    $state.SuppressPathChanged = $true
                    try {
                        $state.SelectedFoobarDir = ''
                        $targetPathBox.Text = $folderDlg.SelectedPath
                    } finally {
                        $state.SuppressPathChanged = $false
                    }
                    $pathDebounceTimer.Stop()
                    & $refreshStatus
                }
            } finally {
                $folderDlg.Dispose()
            }
        } catch {
            $errorCardText.Text = "Could not open folder picker: $($_.Exception.Message)"
            $errorCard.Visibility = [System.Windows.Visibility]::Visible
        }
    })

    $useLocalComponentBtn.Add_Click($pickLocalComponent)
    $replaceLocalComponentBtn.Add_Click($pickLocalComponent)
    $clearLocalComponentBtn.Add_Click({
        $state.SelectedLocalComponent = ''
        & $updateLocalComponentUi
        & $refreshStatus
    })

    $setBusyState = {
        param([bool]$Busy)
        $state.IsInstalling = $Busy
        $targetPathBox.IsEnabled = (-not $Busy)
        $browseExeButton.IsEnabled = (-not $Busy)
        $browseFolderButton.IsEnabled = (-not $Busy)
        $downloadWebView2Check.IsEnabled = (-not $Busy)
        $useLocalComponentBtn.IsEnabled = (-not $Busy)
        $replaceLocalComponentBtn.IsEnabled = (-not $Busy)
        $clearLocalComponentBtn.IsEnabled = (-not $Busy)
        $installButton.IsEnabled = (-not $Busy)
        $closeButton.IsEnabled = (-not $Busy)
        if ($Busy) {
            $installButton.Content = 'Installing...'
        } else {
            $installButton.Content = 'Install Atelier'
        }
    }

    $cleanupWorker = {
        if ($null -ne $state.PathDebounceTimer) {
            $state.PathDebounceTimer.Stop()
        }
        if ($null -ne $state.PollTimer) {
            $state.PollTimer.Stop()
            $state.PollTimer = $null
        }
        if ($null -ne $state.WorkerPowerShell) {
            try { $state.WorkerPowerShell.Dispose() } catch { Write-Verbose ("WorkerPowerShell dispose warning: {0}" -f $_.Exception.Message) }
            $state.WorkerPowerShell = $null
        }
        if ($null -ne $state.WorkerRunspace) {
            try { $state.WorkerRunspace.Close() } catch { Write-Verbose ("WorkerRunspace close warning: {0}" -f $_.Exception.Message) }
            try { $state.WorkerRunspace.Dispose() } catch { Write-Verbose ("WorkerRunspace dispose warning: {0}" -f $_.Exception.Message) }
            $state.WorkerRunspace = $null
        }
        $state.WorkerAsyncResult = $null
    }

    $installButton.Add_Click({
        if ($state.IsInstalling) { return }

        $targetInput = $targetPathBox.Text.Trim().Trim('"')
        $info = Inspect-FoobarTarget -InputPath $targetInput -FoobarDirHint $state.SelectedFoobarDir
        if (-not $info.IsValid) {
            $errorCardText.Text = $info.ErrorMessage
            $errorCard.Visibility = [System.Windows.Visibility]::Visible
            return
        }

        $localComp = $state.SelectedLocalComponent
        $doWebView2 = (-not [string]::IsNullOrWhiteSpace($localComp)) -or ((-not $info.WebView2Installed) -and ($downloadWebView2Check.IsChecked -eq $true))

        $completionCard.Visibility = [System.Windows.Visibility]::Collapsed
        $errorCard.Visibility = [System.Windows.Visibility]::Collapsed
        $logTextBox.Text = ''
        $installProgressBar.Value = 5
        & $appendLog 'Starting Atelier installation...'
        & $setBusyState $true

        $queue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[psobject]'
        $state.LogQueue = $queue

        $workerBlock = {
            param(
                [string]$ScriptPath,
                [string]$TargetDirArg,
                [bool]$UsePrebuiltArg,
                [bool]$InstallWebView2Arg,
                [string]$ComponentPathArg,
                [string]$FoobarDirArg,
                $ProgressQueue
            )

            $ErrorActionPreference = 'Stop'
            . $ScriptPath -LoadFunctionsOnly

            $cb = {
                param([int]$Pct, [string]$Msg)
                $ProgressQueue.Enqueue([PSCustomObject]@{ Percent = $Pct; Message = $Msg })
            }

            $prevNativeEap = $ErrorActionPreference
            try {
                return Invoke-AtelierInstallation `
                    -TargetDir $TargetDirArg `
                    -UsePrebuilt:$UsePrebuiltArg `
                    -InstallWebView2:$InstallWebView2Arg `
                    -ComponentPath $ComponentPathArg `
                    -FoobarDir $FoobarDirArg `
                    -OnProgress $cb
            } finally {
                $ErrorActionPreference = $prevNativeEap
            }
        }

        try {
            $rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace()
            $state.WorkerRunspace = $rs
            $rs.Open()
            $ps = [System.Management.Automation.PowerShell]::Create()
            $ps.Runspace = $rs
            $state.WorkerPowerShell = $ps

            $null = $ps.AddScript($workerBlock).
                AddArgument($InstallScriptPath).
                AddArgument($targetInput).
                AddArgument($UsePrebuilt.IsPresent).
                AddArgument($doWebView2).
                AddArgument($localComp).
                AddArgument($state.SelectedFoobarDir).
                AddArgument($queue)

            $state.WorkerAsyncResult = $ps.BeginInvoke()

            $timer = New-Object System.Windows.Threading.DispatcherTimer
            $timer.Interval = [TimeSpan]::FromMilliseconds(80)
            $timer.Add_Tick({
                $item = $null
                while ($state.LogQueue.TryDequeue([ref]$item)) {
                    if ($item.Percent -ge 0 -and $item.Percent -le 100) {
                        $installProgressBar.Value = $item.Percent
                    }
                    if (-not [string]::IsNullOrWhiteSpace($item.Message)) {
                        & $appendLog $item.Message
                    }
                }

                if ($null -ne $state.WorkerAsyncResult -and $state.WorkerAsyncResult.IsCompleted) {
                    $psLocal = $state.WorkerPowerShell
                    $arLocal = $state.WorkerAsyncResult
                    $state.PollTimer.Stop()

                    # Drain any remaining log items
                    while ($state.LogQueue.TryDequeue([ref]$item)) {
                        if ($item.Percent -ge 0 -and $item.Percent -le 100) {
                            $installProgressBar.Value = $item.Percent
                        }
                        if (-not [string]::IsNullOrWhiteSpace($item.Message)) {
                            & $appendLog $item.Message
                        }
                    }

                    $installSucceeded = $false
                    $installOutput = $null
                    $errorMessage = $null

                    try {
                        $outputCollection = $psLocal.EndInvoke($arLocal)
                        $nonNativeErrors = @($psLocal.Streams.Error | Where-Object {
                            $_.FullyQualifiedErrorId -notmatch '^NativeCommandError'
                        })
                        if ($nonNativeErrors.Count -gt 0) {
                            $errorMessage = $nonNativeErrors[0].Exception.Message
                        } elseif ($psLocal.Streams.Error.Count -gt 0 -and ($outputCollection.Count -eq 0)) {
                            $errorMessage = $psLocal.Streams.Error[0].Exception.Message
                        } else {
                            $installOutput = $outputCollection | Select-Object -Last 1
                            $installSucceeded = $true
                        }
                    } catch {
                        if ($_.Exception.InnerException) {
                            $errorMessage = $_.Exception.InnerException.Message
                        } else {
                            $errorMessage = $_.Exception.Message
                        }
                    } finally {
                        & $cleanupWorker
                        & $setBusyState $false
                    }

                    if ($installSucceeded -and $null -ne $installOutput) {
                        $installProgressBar.Value = 100
                        $state.SelectedLocalComponent = ''
                        & $updateLocalComponentUi
                        & $refreshStatus

                        $completionTitle.Text = 'Atelier installed successfully'
                        $dotSep = [string][char]0x00B7
                        $summaryLine = "Installed to: $($installOutput.DestDir)"
                        if ($installOutput.WebView2JustInstalled) {
                            $summaryLine = $summaryLine + "  $dotSep  foo_ui_webview2 installed"
                        }
                        $completionPathText.Text = $summaryLine

                        $arrow = [string][char]0x2192
                        $instruction = "Choose WebView2 UI when foobar2000 prompts (or Preferences $arrow Display $arrow User Interface Module $arrow WebView2 UI)."
                        if ($installOutput.ThemeSelectionMode -eq 'auto-atelier' -or $installOutput.ThemeName -eq 'atelier') {
                            $instruction = $instruction + [Environment]::NewLine + "Press Ctrl + P $arrow Display $arrow WebView2 UI $arrow select atelier."
                        }
                        $completionStepText.Text = $instruction
                        $completionCard.Visibility = [System.Windows.Visibility]::Visible

                        if (-not [string]::IsNullOrWhiteSpace($installOutput.FoobarExePath) -and (Test-Path -LiteralPath $installOutput.FoobarExePath -PathType Leaf)) {
                            $state.LaunchExePath = $installOutput.FoobarExePath
                            $installButton.Visibility = [System.Windows.Visibility]::Collapsed
                            $launchButton.Visibility = [System.Windows.Visibility]::Visible
                        }
                    } else {
                        if ([string]::IsNullOrWhiteSpace($errorMessage)) {
                            $errorMessage = 'Installation failed due to an unexpected error.'
                        }
                        & $appendLog ("ERROR: " + $errorMessage)
                        $errorCardText.Text = $errorMessage
                        $errorCard.Visibility = [System.Windows.Visibility]::Visible
                    }
                }
            })

            $state.PollTimer = $timer
            $timer.Start()
        } catch {
            & $cleanupWorker
            & $setBusyState $false
            $initErr = if ($_.Exception.InnerException) { $_.Exception.InnerException.Message } else { $_.Exception.Message }
            if ([string]::IsNullOrWhiteSpace($initErr)) {
                $initErr = 'Failed to initialize installation worker.'
            }
            & $appendLog ("ERROR: " + $initErr)
            $errorCardText.Text = $initErr
            $errorCard.Visibility = [System.Windows.Visibility]::Visible
        }
    })

    $launchButton.Add_Click({
        if (-not [string]::IsNullOrWhiteSpace($state.LaunchExePath) -and (Test-Path -LiteralPath $state.LaunchExePath -PathType Leaf)) {
            try {
                Start-Process -FilePath $state.LaunchExePath
                $window.Close()
            } catch {
                $errorCardText.Text = "Could not launch foobar2000: $($_.Exception.Message)"
                $errorCard.Visibility = [System.Windows.Visibility]::Visible
            }
        }
    })

    $closeButton.Add_Click({
        if (-not $state.IsInstalling) {
            $window.Close()
        }
    })

    $window.Add_Closing({
        param($sender, $e)
        if ($state.IsInstalling) {
            $e.Cancel = $true
            return
        }
        & $cleanupWorker
    })

    & $refreshStatus
    $null = $window.ShowDialog()
}
