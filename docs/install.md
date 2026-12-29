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

Settings shows when a new version is there. You update by hand, or [with a button](#update-with-a-button).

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

## Update with a button

`docket-helper` is a small program next to Docket. Under **Settings**, the button **Update** then installs the new version. The helper downloads it, stops Docket, copies the data folder and starts the new version. If that does not start within 2 minutes, the helper puts the old version and its data back. What you or an agent saved in these minutes is lost then.

The helper needs Linux on x86-64 with systemd, Docker with Compose, and an image with a version in `compose.yaml`. That version must be 0.2.0 or higher: [update by hand](#update) first when it is lower. The helper can control Docker, as you can. Docket itself cannot: it only leaves a note for the helper, which installs nothing but the latest release. Without a login, each device in your network can press the button.

1. Install the program, and its service:

   ```sh
   curl -LO https://github.com/daniel-kindl/docket/releases/latest/download/docket-helper.gz
   curl -LO https://github.com/daniel-kindl/docket/releases/latest/download/docket-helper.service
   gunzip docket-helper.gz
   sudo install -m 755 docket-helper /usr/local/bin/
   sudo install -m 644 docket-helper.service /etc/systemd/system/
   ```

2. In `/etc/systemd/system/docket-helper.service`, set `User` and `Group` to the two numbers of `user` in `compose.yaml`, and the path of your `compose.yaml` in `ExecStart`.

3. In the folder of `compose.yaml`, make the two folders that Docket and the helper share:

   ```sh
   mkdir -p update/request update/status
   ```

4. In `compose.yaml`, add these lines to `environment` and to `volumes`, or remove the `#` before them:

   ```yaml
   environment:
     DOCKET_UPDATE_DIR: /update
   volumes:
     - ./update/request:/update/request
     - ./update/status:/update/status:ro
   ```

5. Start both:

   ```sh
   docker compose up -d
   sudo systemctl enable --now docket-helper
   ```

If the button does not come with a new version, `journalctl -u docket-helper` says why. The copy of the data from before the last update is in `/var/lib/docket-helper/data-before`. The helper changes the version in `compose.yaml` and nothing else there. It does not update itself or the [skills of your agents](agents.md#install-the-skills).

## Run it from the source

You need Node 24 or later.

```sh
npm ci
npm run build
node dist/server/main.js set-password
npm start
```

Open <http://localhost:8420>, log in and create a project. Then create a key for each agent under **Settings**.
