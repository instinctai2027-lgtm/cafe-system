# Cafe System — offline bundle

Release `offline-v1` carries `cafe-offline.tar.gz`: the cafe system packaged to run from a flash drive with no internet.

## Run it

- Linux: unpack, then `./start-linux.sh` and open http://localhost:3000
- Windows: unpack, then double-click `start-windows.bat`

Demo accounts: `manager.zayed@demo.local` / `Demo#Pass1` (cashier: `cashier.zayed@demo.local`, manager PIN 2468).

The archive contains the app, its own embedded database, and Node for Linux and Windows, so nothing is downloaded at run time.
