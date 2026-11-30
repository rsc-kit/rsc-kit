// Not a client module: the panel's server layout reads the string, and a
// "use client" file would hand it a client reference instead.

export const THEME_KEY = 'rsc-kit-press-theme'

/** Where the choice was kept before the package was press: read once, then moved. */
const OLD_THEME_KEY = 'rsc-kit-admin-theme'

/**
 * Applies the stored theme, or the system's, before the first paint - as an
 * inline script at the top of the panel, so a dark system never shows a light
 * page first. A string, so it runs without React. A visitor who chose under
 * the old key keeps their choice: it is moved to the new one on this first read,
 * before the mode toggle looks.
 */
export const themeScript = `(function(){var s,t;try{s=localStorage;t=s.getItem('${THEME_KEY}');if(t===null&&(t=s.getItem('${OLD_THEME_KEY}'))!==null){s.setItem('${THEME_KEY}',t);s.removeItem('${OLD_THEME_KEY}')}}catch(e){}var d=t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'})()`
