# Application design

Use the existing light dashboard shell: a fixed desktop sidebar, a mobile
drawer, a top bar, and a scrollable content area. Administrative work belongs
inside this shell so Jasper can return to normal campaign work directly.

The current visual system is documented in app/globals.css. Use its existing
background, foreground, surface, border, muted, accent, success, and error
tokens. The accent is orange; use it for primary actions and active controls.
Keep the established system sans-serif typeface, compact rounded controls,
thin borders, visible focus rings, and restrained spacing.

Administration uses people/access and workspace views, readable tables with
responsive layouts, and inline forms. Show explicit labels for platform roles
and workspace roles. Avoid decorative imagery, new colors, animations,
identical metric cards, and unnecessary modal dialogs. Use status text as well
as color, prevent duplicate submissions, retain form input after errors, and
announce save results. Apply the existing light theme because users perform
access-management tasks within that established application context.
