/**
 * Use this function to load Datopus
 *
 * @param object - d The window
 * @param object - a The document
 * @param string - t "script", the tag name of script elements
 * @param string - o The source of the Datopus script. Make sure you get the latest version.
 * @param string - p The Datopus namespace. The Datopus user should set this.
 * @param undefined - u The new script (to be created inside the function)
 * @param undefined - s The first script on the page (to be found inside the function)
 */
; (function (d, a, t, o, p, u, s) {
    // Stop if the Datopus namespace p already exists
    if (!d[p]) {

        const storageKeys = {
            view: `${p}:prevViewFeature`,
            action0: `${p}:prevActionFeature0`,
            action1: `${p}:prevActionFeature1`
        };

        // Initialize localStorage items
        Object.values(storageKeys).forEach(key => t.setItem(key, ''));

        // Initialize the 'GlobalDatopusNamespace' array
        d.GlobalDatopusNamespace = d.GlobalDatopusNamespace || [];
        d.GlobalDatopusNamespace.push(p);

        // Create the Datopus function
        d[p] = function (...args) {
            if (['trackView', 'trackAction'].includes(args[0])) {
                if (args.length < 3)
                    Array.prototype.push.call(args, {});
                if (args[0] === 'trackView') {
                    args[2].prevFeature = t.getItem(storageKeys.view);
                    t.setItem(storageKeys.view, args[1]);
                } else {
                    if (t.getItem(storageKeys.action1) === args[1]) {
                        args[2].prevFeature = t.getItem(storageKeys.action0);
                    } else {
                        args[2].prevFeature = t.getItem(storageKeys.action1);
                        t.setItem(storageKeys.action0, args[2].prevFeature);
                        t.setItem(storageKeys.action1, args[1]);
                    }
                }
            }
            (d[p].q = d[p].q || []).push(args);
        };

        // Initialise the asynchronous queue
        d[p].q = d[p].q || [];

        // Create a new script element
        u = a.createElement('script');
        // Get the first script on the page
        s = a.getElementsByTagName('script')[0];
        // The new script should load asynchronously
        u.async = true;
        // Load Datopus
        u.src = o;
        // Insert the Datopus script before every other script so it executes as soon as possible
        s.parentNode.insertBefore(u, s);

    }
}(window, document, localStorage, 'https://datopus.blob.core.windows.net/scripts/ds.min.js', 'datopus'));