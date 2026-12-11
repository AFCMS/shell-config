# Scripting the Ptyxis terminal font

Ptyxis 50.1 stores its **font family and base point size together in `font-name`**. Set
`use-system-font` to `false` to use that value. These are per-user, app-wide settings, not
profile settings: `org.gnome.Ptyxis.Profile` has no font family or point-size key. Its
`cell-height-scale` and `cell-width-scale` change spacing, not the font. Tab zoom can
change the displayed size independently of the configured base size.
[Ptyxis schema][ptyxis-schema] · [Tab zoom implementation][ptyxis-zoom]

## Native package

Run this from the desktop user's session, not with `sudo`. Substitute an installed
monospace font family and the desired size:

```sh
gsettings set org.gnome.Ptyxis font-name "'Hack Nerd Font Mono 13'" &&
  gsettings set org.gnome.Ptyxis use-system-font false
```

Verify the stored values (`'Hack Nerd Font Mono 13'` and `false`):

```sh
gsettings get org.gnome.Ptyxis font-name
gsettings get org.gnome.Ptyxis use-system-font
```

The inner single quotes are part of the serialized GVariant string; the shell's outer
double quotes keep it in one argument. Ptyxis reads a Pango font description, so the final
`13` means 13 points, not pixels. A value such as `13.5` is also valid. For the native
dconf backend, writes require the intended user's D-Bus session; checking the schema and
reading the keys back helps distinguish a successful write from a missing schema or a
different settings session. Ptyxis binds the app-wide font to the terminal, so changing
it updates existing tabs without restarting Ptyxis; their zoom still applies.
If the keys are correct but the face looks wrong, run
`fc-match -f '%{family}\n' 'Hack Nerd Font Mono'` on the desktop host and check that
it reports the requested family, not a fallback.
[GLib gsettings manual][gsettings] · [Pango font syntax][pango] · [Ptyxis font selection][ptyxis-font] · [Live terminal binding][ptyxis-bind]

## When “Use System Font” is on

With `use-system-font=true` (the upstream default), Ptyxis ignores its stored
`font-name` and uses the system monospace font description, including its size.
It reads and watches `org.gnome.desktop.interface` / `monospace-font-name` through the
desktop Settings portal; on GNOME this is the desktop's shared monospace font setting.
To make Ptyxis follow it again without erasing the saved custom description:

```sh
gsettings set org.gnome.Ptyxis use-system-font true
```

Leave `org.gnome.desktop.interface monospace-font-name` alone unless you want to change
the GNOME-wide setting for other apps that use it, too.
[Ptyxis schema][ptyxis-schema] · [Ptyxis font selection][ptyxis-font] · [Settings portal integration][ptyxis-portal] · [GNOME desktop schema][gnome-font]

## Flathub package

For the stable Flathub build, run `gsettings` **inside** the Flatpak. Its application ID
is `app.devsuite.Ptyxis`, but the manifest sets only the application ID, leaving the
Ptyxis 50.1 GSettings schema ID at `org.gnome.Ptyxis`. Do not assume a host
`gsettings` write reaches the Flatpak's settings: Flatpak redirects the app's config
directory and does not require direct access to host dconf.
[Flathub manifest][flathub] · [Ptyxis build defaults][ptyxis-build] · [Flatpak run manual][flatpak-run] · [Flatpak dconf documentation][flatpak-dconf]

```sh
flatpak run --command=gsettings app.devsuite.Ptyxis set org.gnome.Ptyxis font-name "'Hack Nerd Font Mono 13'" &&
  flatpak run --command=gsettings app.devsuite.Ptyxis set org.gnome.Ptyxis use-system-font false

flatpak run --command=gsettings app.devsuite.Ptyxis get org.gnome.Ptyxis font-name
flatpak run --command=gsettings app.devsuite.Ptyxis get org.gnome.Ptyxis use-system-font
```

For other builds, check both IDs instead of copying the stable command:
`flatpak list --app` lists installed application IDs, and
`flatpak run --command=gsettings APP_ID list-schemas` lists schemas inside that build.
Upstream's nightly example uses `org.gnome.Ptyxis.Devel` for the application and a
separate development schema namespace. Fonts installed under
`$XDG_DATA_HOME/fonts` (normally `~/.local/share/fonts`) are exposed to Flatpak, so a
font does not need to be installed separately in the sandbox.
[Ptyxis README][ptyxis-readme] · [Flatpak font integration][flatpak-fonts]

## In shell-config

The [Ptyxis configurator](../../src/apps/ptyxis.ts) sets Hack Nerd Font Mono at 10 points
after font installation. It runs GJS on the host for native Ptyxis, and inside
`app.devsuite.Ptyxis` for Flathub. `Gio.Settings.get_user_value()` detects explicitly
saved values even when they match the defaults. If either font key has been set by the
user or differs from the schema default, neither key is changed.
[GIO user value API][gio-user-value]

## Verification

On Fedora's native `ptyxis-50.1-6.fc45`, the installed schema and `gsettings` confirmed
that both keys are global, with defaults of `true` and `'Monospace 10'`. Tests against
an isolated keyfile backend and a private D-Bus session with the native dconf backend
used temporary configuration directories. They wrote, read back and reset both keys;
the keyfile test also verified that re-enabling the system font retained the custom
description. No live desktop settings were changed. The stable Flatpak commands were
checked against its manifest and upstream build defaults, but not run against an
installed Flatpak.

[ptyxis-schema]: https://gitlab.gnome.org/GNOME/ptyxis/-/blob/50.1/src/org.gnome.Ptyxis.gschema.xml.in
[ptyxis-font]: https://gitlab.gnome.org/GNOME/ptyxis/-/blob/50.1/src/ptyxis-settings.c#L887-905
[ptyxis-bind]: https://gitlab.gnome.org/GNOME/ptyxis/-/blob/50.1/src/ptyxis-tab.c#L903-905
[ptyxis-zoom]: https://gitlab.gnome.org/GNOME/ptyxis/-/blob/50.1/src/ptyxis-tab.c#L1734-1740
[ptyxis-portal]: https://gitlab.gnome.org/GNOME/ptyxis/-/blob/50.1/src/ptyxis-application.c#L675-752
[ptyxis-build]: https://gitlab.gnome.org/GNOME/ptyxis/-/blob/50.1/meson.build#L12-45
[ptyxis-readme]: https://gitlab.gnome.org/GNOME/ptyxis/-/blob/50.1/README.md#customization--theming
[gsettings]: https://github.com/GNOME/glib/blob/main/docs/reference/gio/gsettings.rst
[gio-user-value]: https://docs.gtk.org/gio/method.Settings.get_user_value.html
[pango]: https://docs.gtk.org/Pango/type_func.FontDescription.from_string.html
[gnome-font]: https://github.com/GNOME/gsettings-desktop-schemas/blob/main/schemas/org.gnome.desktop.interface.gschema.xml.in#L165-L172
[flathub]: https://github.com/flathub/app.devsuite.Ptyxis/blob/master/app.devsuite.Ptyxis.json
[flatpak-run]: https://github.com/flatpak/flatpak/blob/main/doc/flatpak-run.xml
[flatpak-dconf]: https://docs.flatpak.org/en/latest/sandbox-permissions.html#dconf-access
[flatpak-fonts]: https://docs.flatpak.org/en/latest/desktop-integration.html#fonts
