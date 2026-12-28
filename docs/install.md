# Install it on a home server

You need Docker with Compose, or Podman. The image is for x86-64 and needs no AVX.

## Start it

1. Make a folder for Docket, and in it the folders for its data, its copies and its secrets:

   ```sh
   mkdir docket && cd docket
   mkdir -m 700 data backup secrets
   curl -LO https://github.com/daniel-kindl/docket/releases/latest/download/compose.yaml
   ```

2. In `compose.yaml`, set `user` to the output of `id -u` and `id -g`, `DOCKET_ORIGINS` to the addresses under which you open Docket, and your time zone. [Settings](settings.md) has the rest.

3. Set your password, and start Docket. Without a [login](#without-a-login), you need no password:

   ```sh
   docker compose run --rm docket set-password
   docker compose up -d
   ```

4. Open one of the addresses, log in and create a project. Then create a key for each agent under **Settings**, and [connect it](agents.md).

With Podman without root, use `podman` and `podman-compose` in the place of `docker` and `docker compose`, and run `export PODMAN_USERNS=keep-id` first. Without it, the container cannot write to your folders.

The port is open to your home network, also when a firewall such as `ufw` runs, because Docker goes around it. Plain HTTP sends the password and the keys without encryption.

## Without a login

With `DOCKET_LOGIN: 'off'` in `compose.yaml`, the pages open without a password. Then each device and each program that reaches the port can do all that you can: read each task, complete and delete tasks, and create keys. An agent on your network could accept its own work, and the history would show it as yours. Use this only in a network where you trust each device. It applies to all addresses of `DOCKET_ORIGINS`.

Agents still need a key, because the key says who did what. Docket still refuses requests from other websites.

## HTTPS through Tailscale

With [Tailscale](https://tailscale.com) on the server, your devices reach Docket from everywhere with HTTPS:

```sh
sudo tailscale serve --bg 8420
```

If `ports` in `compose.yaml` names an address, such as `192.0.2.10:8420:8420`, use `http://192.0.2.10:8420` in the place of `8420`.

The first time, Tailscale asks you to turn on HTTPS for your network. The name of the server is then in the public list of certificates. The command prints the address, such as `https://<server>.<network>.ts.net`. Add it to `DOCKET_ORIGINS` and run `docker compose up -d` again. Each address has its own login.

## On the phone

You need the HTTPS address. On Android, open it in Chrome, select **Install and create shortcut** in the menu and then **Install**. Docket is then in the share menu for text, links, images and files. **Share image** in Chrome gives only the address of the image, so share the image itself from your gallery. What you share opens as a new idea, and **Save** puts it into the Dump. A share that you did not save or cancel stays on the phone and opens again with Docket.

## Update

1. Stop Docket, and keep its data as it is now:

   ```sh
   docker compose stop
   cp -a data data-before
   ```

2. Set the new version in `compose.yaml`, and start it:

   ```sh
   docker compose pull
   docker compose up -d
   ```

3. Install the skills in the same version, as [in the guide for agents](agents.md#install-the-skills). When all works, delete `data-before`.

Docket updates its database at the start, or stops without a change to it. An older version cannot open the updated database. To go back, put `data-before` in the place of `data` and set the old version again.

## Run it from the source

You need Node 24 or later.

```sh
npm ci
npm run build
node dist/server/main.js set-password
npm start
```

Open <http://localhost:8420>, log in and create a project. Then create a key for each agent under **Settings**.
