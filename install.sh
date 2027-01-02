#!/bin/sh
# install.sh -- set up peasant from this checkout, or bring an earlier setup up to date.
#
# It builds and downloads nothing: peasant is plain JavaScript and runs from here.
# What it does is the copying that is easy to forget:
#
#   - checks that Node is there and new enough
#   - creates the user's .env from example.env, once, and never touches it again
#   - copies examples/commands/ to where slash commands are read from
#   - links the launcher into ~/.local/bin, unless `peasant` already runs this checkout
#
# Run it again after a git pull: the copied commands do not follow the checkout.
# A command that differs is replaced, and the old one is kept beside it as .bak.
#
# Where the files go is asked of peasant's own code, so PEASANT_HOME and
# XDG_CONFIG_HOME mean here what they mean there. POSIX sh, like the launcher.

set -eu

case ${1-} in
    '') ;;
    -h|--help)
        echo "usage: ./install.sh"
        echo "Creates your .env if there is none, copies the example commands and links peasant into ~/.local/bin."
        echo "Run it again after updating the checkout. Nothing of yours is overwritten without a backup."
        exit 0 ;;
    *) echo "install.sh: unknown argument '$1'; it takes none (see --help)" >&2; exit 2 ;;
esac

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)

if ! command -v node >/dev/null 2>&1; then
    echo "install.sh: node is not on the PATH, and peasant runs on it: https://nodejs.org/" >&2
    echo "            The version it needs is under \"engines\" in $here/package.json." >&2
    exit 127
fi

# Stops here, with peasant's own message, on a Node that is too old.
where=$(node --input-type=module -e '
    import path from "node:path";
    import { pathToFileURL } from "node:url";
    const from = (file) => import(pathToFileURL(path.join(process.argv[1], "src", file)).href);
    (await from("compat/Preflight.js")).assertRunnable();
    console.log(path.resolve((await from("config/Env.js")).configFiles()[0]));
    console.log(path.resolve((await from("cli/commands.js")).commandDirs()[0]));
' "$here")
env_file=$(printf '%s\n' "$where" | sed -n 1p)
commands=$(printf '%s\n' "$where" | sed -n 2p)
unfinished=0

echo "Settings"
if [ -e "$env_file" ]; then
    echo "  kept       $env_file"
else
    mkdir -p "$(dirname "$env_file")"
    # It will hold keys, so nobody else may read it.
    (umask 077 && cp "$here/example.env" "$env_file")
    echo "  created    $env_file"
fi

echo "Commands, in $commands"
mkdir -p "$commands"
for source in "$here"/examples/commands/*.md; do
    name=$(basename "$source")
    target=$commands/$name
    if cmp -s "$source" "$target"; then
        echo "  unchanged  /${name%.md}"
        continue
    fi
    cp "$source" "$target.new"
    if [ -e "$target" ] || [ -L "$target" ]; then
        # An older copy and one the user has edited look the same from here, so keep it.
        backup=$target.bak
        n=1
        while [ -e "$backup" ] || [ -L "$backup" ]; do
            n=$((n + 1))
            backup=$target.bak$n
        done
        mv "$target" "$backup"
        did="updated    /${name%.md} (the old one is $(basename "$backup"))"
    else
        did="installed  /${name%.md}"
    fi
    mv "$target.new" "$target"
    echo "  $did"
done

# Whether a path leads to this checkout's launcher, through any number of links.
ours() {
    node -e '
        const real = (p) => { try { return require("fs").realpathSync(p); } catch { return null; } };
        process.exit(real(process.argv[1]) === real(process.argv[2]) ? 0 : 1);
    ' "$1" "$here/peasant"
}

echo "Launcher"
link=$HOME/.local/bin/peasant
found=$(command -v peasant || true)
if [ -n "$found" ] && ours "$found"; then
    echo "  unchanged  $found"
else
    if [ -e "$link" ] && ! ours "$link"; then
        echo "  NOT LINKED $link is something else. Move it away and run this again." >&2
        unfinished=1
    elif [ -e "$link" ]; then
        echo "  unchanged  $link"
    else
        mkdir -p "$HOME/.local/bin"
        # A link that is there and leads nowhere is left from a checkout that has moved.
        rm -f "$link"
        ln -s "$here/peasant" "$link"
        echo "  linked     $link"
    fi
    if [ "$unfinished" = 0 ]; then
        found=$(command -v peasant || true)
        if [ -z "$found" ]; then
            echo "  ~/.local/bin is not on your PATH. Add this to your shell's startup file, such as ~/.profile:"
            # shellcheck disable=SC2016 # to be typed as it is
            echo '      export PATH="$HOME/.local/bin:$PATH"'
        elif ! ours "$found"; then
            echo "  but typing 'peasant' runs $found, which comes first on your PATH"
        fi
    fi
fi

cat <<EOF

Next:
  1. Put a key, or the address of a local model, in $env_file
  2. Run 'peasant doctor' to see what it found
  3. For music, give each working folder a .peasant/mcp.json: see "Setting up" in $here/README.md
EOF
exit "$unfinished"
