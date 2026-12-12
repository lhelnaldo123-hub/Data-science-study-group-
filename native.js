// Behaviour of the Android app. Does nothing in a normal browser or the desktop app.
const C = window.Capacitor, native = !!(C && C.isNativePlatform && C.isNativePlatform());
if (native) {
  document.documentElement.classList.add('native');
  const A = C.Plugins && C.Plugins.App, $ = id => document.getElementById(id);
  if (A && A.addListener) {
    // the phone's back button closes the top sheet, leaves a chat, clears a selection, and only then sends the app to the background
    A.addListener('backButton', () => {
      const ov = [...document.querySelectorAll('.ov:not([hidden])')].pop();
      if (ov) { ov.hidden = true; return; }
      if (document.body.classList.contains('selecting') && $('selx')) { $('selx').click(); return; }
      if ($('dm') && !$('dm').hidden && $('dmback')) { $('dmback').click(); return; }
      if (A.minimizeApp) A.minimizeApp(); else if (A.exitApp) A.exitApp();
    });
  }
}
if (window.sgDesktop) document.documentElement.classList.add('desktop');
