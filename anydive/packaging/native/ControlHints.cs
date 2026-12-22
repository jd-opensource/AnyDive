using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Automation;

// Short-lived, read-only UIA client. stdout contains only roles and physical
// rectangles. Never request names, text, values or automation patterns.
static class ControlHints {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

    [MTAThread]
    static void Main(string[] args) {
        try {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            var handle = new IntPtr(long.Parse(args[0]));
            uint pid;
            if (handle == IntPtr.Zero || GetForegroundWindow() != handle ||
                GetWindowThreadProcessId(handle, out pid) == 0 || pid != uint.Parse(args[1])) return;
            var root = AutomationElement.FromHandle(handle);
            var walker = TreeWalker.ControlViewWalker;
            var queue = new Queue<AutomationElement>();
            var timer = Stopwatch.StartNew();
            queue.Enqueue(root);
            int visited = 0, emitted = 0;
            while (queue.Count > 0 && visited < 384) {
                var parent = queue.Dequeue();
                for (var item = walker.GetFirstChild(parent); item != null; item = walker.GetNextSibling(item)) {
                    if (++visited > 384 || timer.ElapsedMilliseconds > 350 ||
                        GetForegroundWindow() != handle) return;
                    queue.Enqueue(item);
                    var info = item.Current;
                    var role = info.ControlType;
                    if (role != ControlType.Button && role != ControlType.Edit &&
                        role != ControlType.CheckBox && role != ControlType.RadioButton &&
                        role != ControlType.TabItem && role != ControlType.MenuItem &&
                        role != ControlType.Hyperlink && role != ControlType.ComboBox &&
                        role != ControlType.ListItem && role != ControlType.TreeItem) continue;
                    if (!info.IsEnabled || info.IsOffscreen || info.IsPassword) continue;
                    var b = info.BoundingRectangle;
                    if (b.IsEmpty || b.Width < 8 || b.Height < 8) continue;
                    Console.WriteLine("{0} {1} {2} {3} {4}", role.ProgrammaticName.Substring(12),
                        (int)b.X, (int)b.Y, (int)b.Width, (int)b.Height);
                    if (++emitted >= 96) return;
                }
            }
        } catch (Exception) {
            // Providers can disappear mid-traversal. Discard incomplete output.
            Environment.ExitCode = 1;
        }
    }
}
