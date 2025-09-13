import { deflate } from 'pako';
import { record } from 'rrweb';

(function (w, d) {
    const trackerName = w['GlobalDatopusNamespace'].shift();

    if (!trackerName)
        return;

    class TrackerManager {
        #queue;
        #defaultConfig;
        #lastEventTrackedArgs;
        #config;
        #rrwebTrackerInstance;
        #autoCapturerInstance;

        constructor() {
            this.#queue = w[trackerName].q;
            this.#defaultConfig = {
                dataLayerName: 'dataLayer',
                isDebugMode: false,
                isPreventingDuplication: true,
                isGtagInjectable: false,
                gtagConfig: {
                    debug_mode: false,
                    send_page_view: false
                },
                isRrwebEnabled: false,
                isTrackingEnabled: true,
                rrwebCaptureEndpoint: process.env.CAPTURE_API_URL,
                rrwebBlobSendInterval: 20000,
                rrwebRetryQueueInterval: 10000,
            };
            this.#initialize();
        }

        push() {
            return this.#applyFunction(arguments[0]);
        }

        async #newTracker(datasourceId, userConfig) {
            this.#handlePagePathChangeAndBodyTagAttr();

            return this.#getServerConfig(datasourceId).then((serverConfig) => {
                this.#config = this.#defaultConfig;
                this.#config.gaMeasurementId = serverConfig.gaMeasurementId;
                this.#config.isRrwebEnabled = serverConfig.isRRWebTrackingEnabled;
                this.#config.isTrackingEnabled = serverConfig.isTrackingEnabled;

                if (this.#config.isTrackingEnabled === false) {
                    if (this.#config.isDebugMode) console.log("Datopus: Tracking is disabled via configuration.");
                    return;
                } else {
                    if (!this.#autoCapturerInstance) {
                        if (this.#config.isDebugMode) console.log("Datopus: Instantiating AutoCapturer...");
                        this.#autoCapturerInstance = new AutoCapturer(this.#config);
                    }
                }

                if (userConfig)
                    for (const key in userConfig)
                        this.#config[key] = userConfig[key];

                w[this.#config.dataLayerName] = w[this.#config.dataLayerName] || [];

                if (this.#config.isGtagInjectable)
                    this.#insertGtagScript();

                if (this.#config.isRrwebEnabled) {
                    if (!this.#rrwebTrackerInstance) {
                        if (this.#config.isDebugMode) console.log("Datopus: Instantiating RrwebTracker...");
                        this.#rrwebTrackerInstance = new RrwebTracker(this.#config, trackerName);
                    }
                } else {
                    if (this.#config.isDebugMode) console.log("Datopus: RRWeb tracking is disabled via configuration.");
                }

                w[trackerName].q = this;
            });
        }

        async #initialize() {
            for (let i = 0; i < this.#queue.length; i++)
                await this.#applyFunction(this.#queue[i]);
        }
        
        #handlePagePathChangeAndBodyTagAttr() {
            function replaceNumbersWithPlaceholder(url, placeholder) {
                /*
                    user/123/profile >>> user/{id}/profile
                    orders/456 >>> orders/{id}
                */
                return url.replace(/(?<=\/)\d+(?=\/|$)/g, placeholder);
            }

            function set() {
                const feat = `Page: ${replaceNumbersWithPlaceholder(w.location.pathname, '{id}')}`;
                d.body.dataset.dsFeature = feat;
                w[trackerName]('trackView', feat);
            }

            ['pushState', 'replaceState'].forEach(method => {
                const original = w.history[method];
                w.history[method] = function (...args) {
                    const result = original.apply(this, args);
                    set();
                    return result;
                };
            });

            w.addEventListener('popstate', set);
            set();
        }

        async #trackEvent(eventType, featureName, featureParams) {
            if (this.#config.isTrackingEnabled === false) {
                if (this.#config.isDebugMode) console.log("Datopus: Tracking is disabled via configuration. Unable to track event.");
                return;
            }

            const jsonArgs = JSON.stringify(arguments);

            if (this.#config.isPreventingDuplication && this.#lastEventTrackedArgs === jsonArgs)
                return;

            featureParams.send_to = this.#config.gaMeasurementId;
            featureParams.feature = featureName;
            featureParams.eventType = eventType;

            if (this.#config.isRrwebEnabled) {
                featureParams.rrweb_enabled = true;
            }


            this.#pushToDL('event', 'feature_event', featureParams);
            console.log(`Datopus: [${featureParams.prevFeature}] > [${featureParams.feature}]`);

            this.#lastEventTrackedArgs = jsonArgs;
        }

        async #applyFunction(args) {
            const fName = Array.prototype.shift.call(args);
            switch (fName) {
                case 'newTracker':
                    return this.#newTracker(...args);
                case 'trackView':
                    return this.#trackEvent('view', ...args);
                case 'trackAction':
                    return this.#trackEvent('action', ...args);
                default:
                    console.warn(`Unknown plugin function name "${fName}"`);
            }
        }

        #pushToDL() {
            w[this.#config.dataLayerName].push(arguments);
        }

        #insertGtagScript() {
            const script = d.createElement('script');
            const scripts = d.getElementsByTagName('script')[0];
            script.async = true;
            script.src = 'https://www.googletagmanager.com/gtag/js?id=' + this.#config.gaMeasurementId;
            scripts.parentNode.insertBefore(script, scripts);
            this.#pushToDL('js', new Date());
            this.#pushToDL('config', this.#config.gaMeasurementId, this.#config.gtagConfig);
        }

        async #getServerConfig(datasourceId) {
            const url = `${process.env.API_BASE_URL}/config?dsid=${datasourceId}`;
            try {
                const response = await fetch(url);
                if (!response.ok)
                    throw new Error(`Response status: ${response.status}`);

                return await response.json();
            } catch (error) {
                console.error(error.message);
            }
        }

    }

    class AutoCapturer {

        #eventNames = ['copy', 'cut', 'paste', 'change', 'submit', 'click', 'contextmenu', 'select'];
        #dataDsFeatureAttr = '[data-ds-feature]';

        constructor(config) {
            if (config.isTrackingEnabled === false) {
                if (config.isDebugMode) console.log("Datopus AutoCapturer: TrackingEnabled is disabled, skipping initialization.");
                return;
            }

            w.addEventListener('load', () => {
                const featureElems = d.querySelectorAll(this.#dataDsFeatureAttr);
                for (let featureElem of featureElems)
                    this.#addEventListenersToFeatureElem(featureElem);

                const observer = new MutationObserver(mutations => {
                    for (let mutation of mutations)
                        for (let node of mutation.addedNodes) {
                            if (!(node instanceof HTMLElement))
                                continue;

                            if (node.matches(this.#dataDsFeatureAttr))
                                this.#addEventListenersToFeatureElem(node);

                            for (let nodeChild of node.querySelectorAll(this.#dataDsFeatureAttr))
                                this.#addEventListenersToFeatureElem(nodeChild);
                        }
                });
                observer.observe(d.body, { childList: true, subtree: true });
            });
        }

        #addEventListenersToFeatureElem(featureEl) {
            for (let eventName of this.#eventNames)
                this.#addEventListenerToFeatureElem(featureEl, eventName);
        }

        #addEventListenerToFeatureElem(featureEl, eventName) {
            const _this = this;
            featureEl.addEventListener(
                eventName,
                function (e) {
                    if (!e.featureName) {
                        /* Add event listener to the target elem only once */
                        _this.#addEventListenerToTargetElem(e, eventName);
                    }
                    e.featureName = this.dataset.dsFeature;
                },
                { capture: true }
            );
        }

        #addEventListenerToTargetElem(e, eventName) {
            e.target.addEventListener(
                eventName,
                function (e1) {
                    const baseOpts = {
                        elemEvent: eventName,
                        elemTag: this.tagName.toLowerCase(),
                        elemClass: this.getAttribute('class'),
                        elemId: this.getAttribute('id'),
                        elemName: this.getAttribute('name'),
                        elemText: this.innerText,
                        elemRole: this.getAttribute('role'),
                        elemTabIndex: this.getAttribute('tabindex'),
                        elemHasHidden: this.hasAttribute('hidden')
                    };

                    let opts;
                    switch (this.tagName.toLowerCase()) {
                        case 'input':
                        case 'textarea':
                        case 'select':
                            opts = {
                                ...baseOpts,
                                elemValue: this.value,
                                elemPlaceholder: this.getAttribute('placeholder'),
                                elemHasRequired: this.hasAttribute('required'),
                                elemHasDisabled: this.hasAttribute('disabled'),
                                elemHasReadonly: this.hasAttribute('readonly'),
                                elemHasChecked: this.hasAttribute('checked'),
                                elemMin: this.getAttribute('min'),
                                elemMax: this.getAttribute('max'),
                                elemMaxLength: this.getAttribute('maxlength')
                            };
                            break;
                        case 'button':
                            opts = {
                                ...baseOpts,
                                elemType: this.getAttribute('type'),
                                elemHasDisabled: this.hasAttribute('disabled'),
                                elemHasOnClick: this.hasAttribute('onclick')
                            };
                            break;
                        case 'a':
                            opts = {
                                ...baseOpts,
                                elemHref: this.getAttribute('href'),
                                elemTarget: this.getAttribute('target'),
                                elemRel: this.getAttribute('rel'),
                                elemHasDownload: this.hasAttribute('download')
                            };
                            break;
                        case 'img':
                        case 'video':
                        case 'audio':
                            opts = {
                                ...baseOpts,
                                elemSrc: this.getAttribute('src'),
                                elemAlt: this.getAttribute('alt'),
                                elemWidth: this.getAttribute('width'),
                                elemHeight: this.getAttribute('height'),
                                elemHasControls: this.hasAttribute('controls'),
                                elemHasLoop: this.hasAttribute('loop'),
                                elemPoster: this.getAttribute('poster'),
                                elemSrcset: this.getAttribute('srcset')
                            };
                            break;
                        case 'table':
                        case 'tr':
                        case 'td':
                        case 'th':
                            opts = {
                                ...baseOpts,
                                elemRowSpan: this.getAttribute('rowspan'),
                                elemColSpan: this.getAttribute('colspan'),
                                elemScope: this.getAttribute('scope')
                            };
                            break;
                        default:
                            opts = baseOpts;
                    }

                    w[trackerName]('trackAction', e1.featureName, opts);
                },
                { once: true }
            );
        }
    }

    class RrwebTracker {
        #config;
        #blobQueue;
        #retryQueue;
        #rrwebStopFn;
        #sendIntervalId;
        #retryIntervalId;
        #isInitialized;
        #trackerName;
        #sessionId;
        #errorsCount;
        #isFlushing;
    
        // Bound event handlers for correct removal
        #boundHandleUnload;
        #boundHandlePageHide;
        #boundHandleVisibilityChange;
    
        constructor(config, trackerName) {
            if (config?.isRrwebEnabled === false) {
                this.#isInitialized = false;
                if (config?.isDebugMode) console.log("Datopus RRWeb: isRrweb is disabled, skipping.");
                return;
            }
    
            if (!config || !config.gaMeasurementId) {
                console.error("Datopus RRWeb Error: Cannot instantiate RrwebTracker without valid config (missing gaMeasurementId).");
                this.#isInitialized = false;
                return;
            }
    
            this.#config = config;
            this.#trackerName = trackerName;
            this.#blobQueue = new Map();
            this.#retryQueue = [];
            this.#rrwebStopFn = null;
            this.#sendIntervalId = null;
            this.#retryIntervalId = null;
            this.#isInitialized = false;
            this.#sessionId = null;
            this.#errorsCount = 0;
            this.#isFlushing = false;

            this.#boundHandleUnload = this.#handleUnload.bind(this);
            this.#boundHandlePageHide = this.#handlePageHide.bind(this);
            this.#boundHandleVisibilityChange = this.#handleVisibilityChange.bind(this);
    
            this.#initialize();
        }
    
        #initialize() {
            if (this.#isInitialized) {
                if (this.#config.isDebugMode) console.log("Datopus RRWeb: Already initialized, skipping.");
                return;
            }
    
            if (this.#config.isDebugMode) console.log("Datopus RRWeb: Initializing RrwebTracker instance with config:", this.#config);
    
            this.#sendIntervalId = setInterval(this.#sendBlobQueue.bind(this), this.#config.rrwebBlobSendInterval);
            this.#retryIntervalId = setInterval(this.#processRetryQueue.bind(this), this.#config.rrwebRetryQueueInterval);
            if (this.#config.isDebugMode) console.log(`Datopus RRWeb: Intervals set - Send: ${this.#config.rrwebBlobSendInterval}ms, Retry: ${this.#config.rrwebRetryQueueInterval}ms`);
    
            // --- Start rrweb Recording ---
            try {
                this.#rrwebStopFn = record({
                    emit: this.#processRrwebEvent.bind(this),
                });
                if (this.#config.isDebugMode) console.log("Datopus RRWeb: Recording started.");
            } catch (error) {
                if (this.#config.isDebugMode) console.error("Datopus RRWeb Error: Failed to start recording.", error);
                this.#cleanup(); // Cleanup if recording fails
                return;
            }
    
            // Add event listeners using bound methods
            w.addEventListener('beforeunload', this.#boundHandleUnload);
            w.addEventListener('pagehide', this.#boundHandlePageHide);
            w.document.addEventListener('visibilitychange', this.#boundHandleVisibilityChange);
    
            this.#isInitialized = true;
            if (this.#config.isDebugMode) console.log("Datopus RRWeb: RrwebTracker instance successfully initialized.");
        }
    
        #gtag() {
            // Use the dataLayer associated with the main tracker if available and configured
            // Otherwise, fall back to global dataLayer.
            const dataLayerNameToUse = this.#config.isGtagInjectable ? `${this.#trackerName}DataLayer` : 'dataLayer';
            w[dataLayerNameToUse] = w[dataLayerNameToUse] || [];
            w[dataLayerNameToUse].push(arguments);
            if (this.#config.isDebugMode) console.log(`Datopus RRWeb gtag push (${dataLayerNameToUse}):`, arguments);
        }
    
        #addToRetryQueue(payload) {
            if (this.#config.isDebugMode) console.log("Datopus RRWeb: Adding payload to retry queue.", payload);
            this.#retryQueue.push({ payload, timestamp: Date.now() });
        }
    
        #getGaSessionId() {
            return new Promise((resolve) => {
                try {
                    let resolved = false;
                    const timer = setTimeout(() => {
                        if (!resolved) {
                            if (this.#config.isDebugMode) console.warn('Datopus RRWeb Warning: gtag get session_id timed out.');
                            resolve(null); 
                        }
                    }, 2000);

                    this.#gtag('get', this.#config.gaMeasurementId, 'session_id', (sessionId) => {
                        if (!resolved) {
                            clearTimeout(timer);
                            resolved = true;
                            if (sessionId) {
                                if (this.#config.isDebugMode) console.log(`Datopus RRWeb: Retrieved GA Session ID: ${sessionId}`);
                                // cache session id;
                                this.#sessionId = sessionId;
                                resolve(sessionId);
                            } else {
                                 if (this.#config.isDebugMode) console.warn('Datopus RRWeb Warning: gtag get session_id returned null or undefined.');
                                 resolve(null); // Resolve with null if gtag returns no ID
                            }
                        }
                        
                    });
                    // Timeout mechanism
                   
                } catch (err) {
                    if (this.#config.isDebugMode) console.error('Datopus RRWeb Error: Failed to get session_id from GA4:', err);
                    resolve(null); // Resolve with null on error
                }
            });
        }
    
    
        #compressEvent(event) {
            try {
                const compressedBytes = deflate(JSON.stringify(event));
    
                let binaryString = '';
                for (let i = 0; i < compressedBytes.length; i++) {
                    binaryString += String.fromCharCode(compressedBytes[i]);
                }
                return btoa(binaryString);
            } catch (error) {
                if (this.#config.isDebugMode) console.error("Datopus RRWeb Error: Failed during event compression.", error, event);
                return null; // Return null or empty string on failure
            }
        }
    
        #insertIntoBlobQueue(dateKey, compressedEventString) {
            if (!this.#blobQueue.has(dateKey)) {
                this.#blobQueue.set(dateKey, []);
            }
            this.#blobQueue.get(dateKey).push(compressedEventString);
        }
    
        #processRrwebEvent(event) {    
            if (!event.timestamp) event.timestamp = Date.now();
            const compressedEventString = this.#compressEvent(event);
    
            if (compressedEventString !== null) {
                const dateKey = new Date(event.timestamp).toISOString().split('T')[0];
                this.#insertIntoBlobQueue(dateKey, compressedEventString);
            }
        }
    
        #sendSnapshots(payload, keepalive = false, skipRetry = false) {
            const endpoint = this.#config.rrwebCaptureEndpoint;
            if (!endpoint) {
                if (this.#config.isDebugMode) console.error("Datopus RRWeb Error: Capture endpoint is not configured.");
                return; // Don't attempt send if endpoint is missing
            }
            try {
                fetch(endpoint, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                    headers: { 'Content-Type': 'application/json' },
                    keepalive // Crucial for unload/visibility change
                })
                .then(response => {
                    if (!response.ok) {
                        this.#errorsCount++;
                        if (this.#config.isDebugMode) console.error(`Datopus RRWeb Error: Send failed with status ${response.status}. Payload:`, payload);
                        // Only retry on server errors (5xx) and if skipRetry is false
                        if (!skipRetry && response.status >= 500) {
                            this.#addToRetryQueue(payload);
                        }
                    } else if (this.#config.isDebugMode) {
                        console.log("Datopus RRWeb: Send successful.", payload);
                    }
                })
                .catch((err) => {
                    this.#errorsCount++;
                    if (this.#config.isDebugMode) console.error('Datopus RRWeb Error: Fetch failed.', err, payload);
                    if (!skipRetry) { // Only retry if skipRetry is false
                        this.#addToRetryQueue(payload);
                    }
                });
            } catch (err) {
                if (this.#config.isDebugMode) console.error('Datopus RRWeb Error: Unexpected error during send preparation.', err, payload);
                if (!skipRetry) { // Only retry if skipRetry is false
                     this.#addToRetryQueue(payload);
                }
            }
        }
        // NOTE: does require knowing the origin to process SendBeacon, skip this logic for now
        #sendSnapshotsBeacon(payload) {
            const endpoint = this.#config.rrwebCaptureEndpoint;
            // Check if endpoint exists and sendBeacon is supported
            if (!endpoint || !navigator.sendBeacon) return false;
            try {
                const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
                return navigator.sendBeacon(endpoint, blob);
            } catch (e) {
                // Log Beacon errors, potentially due to data size limits
                if (this.#config.isDebugMode) console.error("Datopus RRWeb Error: navigator.sendBeacon failed.", e, "Payload size:", JSON.stringify(payload).length);
                return false;
            }
        }
    
        // Internal method to flush the queue, used by interval, unload, and visibility change
        async #flushQueueAndSend(useKeepalive, skipRetry) {
            this.#isFlushing = true;

            try {
            // Don't flush if not initialized or queue is empty
            if (!this.#isInitialized || this.#blobQueue.size === 0) return;
    
            if (this.#config.isDebugMode) console.log(`Datopus RRWeb: Flushing queue (keepalive: ${useKeepalive}, skipRetry: ${skipRetry})`);
            
            // Use the cached session ID directly for keepalive sends (unload/hide)
            // For interval sends, try fetching if not cached.
            let sessionId = this.#sessionId;

            if (!useKeepalive && !sessionId) {
                sessionId = await this.#getGaSessionId(); // Attempt fetch only for interval sends if needed
            }
    
            if (!sessionId) {
                if (this.#config.isDebugMode) console.warn("Datopus RRWeb: Cannot send queue, GA Session ID unavailable.");
                
                if (useKeepalive) {
                     if (this.#config.isDebugMode) console.warn("Datopus RRWeb: Events for this interval might be lost due to missing session ID.");
                }
                this.#errorsCount++;

                if (this.#errorsCount > 20) {
                    if (this.#config.isDebugMode) console.warn("Receiving too many errors, stopping rrweb tracker...");
                    this.stop();
                }
                return;
            }
    
            const eventsToSend = new Map(this.#blobQueue);
            this.#blobQueue.clear(); // Clear queue immediately after copying

            const payload = {
                session_id: sessionId,
                dates_events: Object.fromEntries(eventsToSend),
                measurement_id: this.#config.gaMeasurementId
            };
    
            if (this.#config.isDebugMode) console.log("Datopus RRWeb: Prepared payload for send:", payload);
    

            this.#sendSnapshots(payload, useKeepalive, skipRetry);

            } finally {
                this.#isFlushing = false;
            }
        }
    
    
        // Regular interval sending
        async #sendBlobQueue() {
            await this.#getGaSessionId();
            await this.#flushQueueAndSend(false, false); // useKeepalive=false, skipRetry=false
        }
    
        #processRetryQueue() {
            if (!this.#isInitialized || this.#retryQueue.length === 0) return;
    
            // Process only items older than a certain threshold or implement max retries if needed
            // Simple immediate retry for now:
            const itemsToRetry = [...this.#retryQueue];
            this.#retryQueue.length = 0; // Clear queue before attempting retry
    
            if (this.#config.isDebugMode) console.log(`Datopus RRWeb: Processing retry queue (${itemsToRetry.length} items).`);
    
            for (const { payload } of itemsToRetry) {
                // Always use skipRetry=true for retries to prevent infinite loops
                if (this.#config.isDebugMode) console.log("Datopus RRWeb: Retrying payload:", payload);
                this.#sendSnapshots(payload, false, true); // keepalive=false, skipRetry=true
            }
        }
    
        #handleUnload() {
            if (this.#isFlushing) return;
            if (!this.#isInitialized) return;
            if (this.#config.isDebugMode) console.log("Datopus RRWeb: Handling page unload (beforeunload).");
    
            this.#flushQueueAndSend(true, true);
        }
    
        #handlePageHide() {
             if (this.#isFlushing) return;
             if (!this.#isInitialized) return;
             if (this.#config.isDebugMode) console.log("Datopus RRWeb: Handling page hide (pagehide).");
             this.#flushQueueAndSend(true, false);
        }
    
        #handleVisibilityChange() {
            if (this.#isFlushing) return;
            if (!this.#isInitialized) return;
            if (w.document.visibilityState === 'hidden') {
                if (this.#config.isDebugMode) console.log("Datopus RRWeb: Handling visibility change (hidden).");
                this.#flushQueueAndSend(true, false);
            } else if (w.document.visibilityState === 'visible') {
                 if (this.#config.isDebugMode) console.log("Datopus RRWeb: Handling visibility change (visible).");
            }
        }
    
        #cleanup() {
            if (this.#config?.isDebugMode) console.log("Datopus RRWeb: Cleaning up resources.");
    
            // Stop rrweb recording
            if (this.#rrwebStopFn) {
                try { this.#rrwebStopFn(); } catch (e) { console.error("RRWeb Error stopping recording:", e); }
                this.#rrwebStopFn = null;
                if (this.#config?.isDebugMode) console.log("Datopus RRWeb: Recording stopped.");
            }
    
            // Clear intervals
            if (this.#sendIntervalId) {
                clearInterval(this.#sendIntervalId);
                this.#sendIntervalId = null;
            }
            if (this.#retryIntervalId) {
                clearInterval(this.#retryIntervalId);
                this.#retryIntervalId = null;
            }
    
            // Remove event listeners using the stored bound references
            w.removeEventListener('beforeunload', this.#boundHandleUnload);
            w.removeEventListener('pagehide', this.#boundHandlePageHide);
            w.document.removeEventListener('visibilitychange', this.#boundHandleVisibilityChange);
    
            this.#blobQueue.clear();
            this.#retryQueue = [];
    
            if (this.#config?.isDebugMode) console.log("Datopus RRWeb: Cleaned up intervals and listeners.");
        }
    
        // Public method to stop the tracker manually
        stop() {
            if (this.#config?.isDebugMode) console.log("Datopus RRWeb: External stop() called.");
            if (!this.#isInitialized) {
                 if (this.#config?.isDebugMode) console.log("Datopus RRWeb: Stop called but not initialized.");
                 return;
            }
            this.#cleanup();
            this.#isInitialized = false;
             if (this.#config?.isDebugMode) console.log("Datopus RRWeb: Tracker stopped and cleaned up.");
        }
    }

    new TrackerManager();

})(window, document);