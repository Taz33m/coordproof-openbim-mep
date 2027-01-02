# CoordProof @VERSION@ browser app

Compare IFC revisions or BCF issue exports on your own computer. The app
makes no uploads and works with the network disconnected. It needs Python
3.11 or later to serve the files and a current desktop browser with
WebAssembly and WebGL 2.

1. Extract the whole folder and open a terminal inside it.
2. Start the server. Only your computer can reach it.

   macOS or Linux

   ```sh
   python3 -m http.server 8000 --bind 127.0.0.1 --directory website
   ```

   Windows

   ```bat
   py -3 -m http.server 8000 --bind 127.0.0.1 --directory website
   ```

3. Open <http://127.0.0.1:8000/app/?sample> and expect one new, one resolved
   and two persistent pairs. Then open <http://127.0.0.1:8000/app/> for your
   own IFC files or <http://127.0.0.1:8000/app/bcf.html> for two BCF exports.
4. Stop the server with Ctrl+C.

Keep project files outside the `website` folder. The browser profile stores
saved rules and approvals, so use a separate profile for confidential work.
Downloaded reports contain filenames, element IDs and relationships. Treat
them like the source models.

Links to the project home page and guides need a connection. Read the
[browser guide](https://github.com/Taz33m/coordproof-openbim-mep/blob/v@VERSION@/web/README.md)
for supported inputs and [limits](https://github.com/Taz33m/coordproof-openbim-mep/blob/v@VERSION@/web/README.md#review-limits).
License texts for the bundled libraries are in `website/app/vendor`.
