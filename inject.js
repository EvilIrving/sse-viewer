// inject.js — MAIN World streaming capture engine for SSE Inspector v2.0.
// Captures native EventSource (including custom named events), fetch() ReadableStream
// (getReader / pipeThrough / pipeTo / for-await), and streaming XMLHttpRequest.
// Zero telemetry, zero console hijacking, zero hardcoded domain blacklists.
(function () {
  if (window.__sse_inspector_inject_v2) {
    return;
  }
  window.__sse_inspector_inject_v2 = true;

  const MAX_REQUEST_BODY_CHARS = 65536;
  const DEFINITE_STREAM_CT = /text\/event-stream|application\/(x-ndjson|ndjson|jsonl|stream\+json|json-seq)/i;
  const CANDIDATE_STREAM_CT = /application\/json|text\/plain/i;

  let streamCounter = 0;
  function nextStreamId(prefix) {
    streamCounter += 1;
    return `${prefix}_${Date.now()}_${streamCounter}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function resolveUrl(input) {
    try {
      return new URL(String(input), window.location.href).href;
    } catch {
      return String(input || '');
    }
  }

  function post(type, payload) {
    try {
      window.postMessage(
        {
          __sse_viewer: true,
          version: 2,
          type,
          time: Date.now(),
          payload,
        },
        '*'
      );
    } catch {
      // Ignore postMessage cloning failures on exotic frames
    }
  }

  function headersToObject(headersInit) {
    const out = {};
    if (!headersInit) return out;
    try {
      if (headersInit instanceof Headers) {
        headersInit.forEach((v, k) => {
          out[k.toLowerCase()] = v;
        });
      } else if (Array.isArray(headersInit)) {
        for (const entry of headersInit) {
          if (Array.isArray(entry) && entry.length >= 2) {
            out[String(entry[0]).toLowerCase()] = String(entry[1]);
          }
        }
      } else if (typeof headersInit === 'object') {
        for (const [k, v] of Object.entries(headersInit)) {
          if (v !== undefined && v !== null) {
            out[k.toLowerCase()] = String(v);
          }
        }
      }
    } catch {}
    return out;
  }

  function serializeRequestBody(body) {
    if (body == null) return null;
    if (typeof body === 'string') {
      return body.length > MAX_REQUEST_BODY_CHARS
        ? body.slice(0, MAX_REQUEST_BODY_CHARS) + '\n/* truncated */'
        : body;
    }
    if (body instanceof URLSearchParams) {
      return body.toString();
    }
    return null;
  }

  function looksLikeStreamText(text) {
    if (!text) return false;
    const trimmed = text.trimStart();
    if (!trimmed) return false;
    // Standard SSE fields or comment line
    if (
      trimmed.startsWith('data:') ||
      trimmed.startsWith('event:') ||
      trimmed.startsWith('id:') ||
      trimmed.startsWith('retry:') ||
      trimmed.startsWith(':')
    ) {
      return true;
    }
    // Vercel AI Data Stream Protocol (e.g. 0:"hello"\n, g:"thought"\n, 9:{...})
    if (/^[02389abcdefg]:/.test(trimmed)) {
      return true;
    }
    // NDJSON: first newline-terminated line is a complete JSON object
    if (trimmed.startsWith('{')) {
      const nl = trimmed.indexOf('\n');
      if (nl > 1) {
        const firstLine = trimmed.slice(0, nl).trim();
        if (firstLine.endsWith('}')) {
          try {
            JSON.parse(firstLine);
            return true;
          } catch {}
        }
      }
    }
    return false;
  }

  function chunkByteLength(value) {
    if (!value) return 0;
    if (typeof value === 'string') return value.length;
    if (typeof value.byteLength === 'number') return value.byteLength;
    return 0;
  }

  // ---------------------------------------------------------------------------
  // 1) Native EventSource (including custom named events via addEventListener)
  // ---------------------------------------------------------------------------
  try {
    const OriginalEventSource = window.EventSource;
    if (typeof OriginalEventSource === 'function') {
      const origAddEventListener = OriginalEventSource.prototype.addEventListener;
      const origClose = OriginalEventSource.prototype.close;

      const WrappedEventSource = function EventSource(url, eventSourceInitDict) {
        const es =
          eventSourceInitDict !== undefined
            ? new OriginalEventSource(url, eventSourceInitDict)
            : new OriginalEventSource(url);

        const resolvedUrl = resolveUrl(url);
        const streamId = nextStreamId('es');
        const hookedEvents = new Set(['open', 'message', 'error']);
        let isClosed = false;

        post('stream-open', {
          streamId,
          url: resolvedUrl,
          method: 'GET',
          status: 200,
          statusText: 'OK',
          protocol: 'eventsource',
          format: 'sse',
          contentType: 'text/event-stream',
          requestHeaders: { accept: 'text/event-stream' },
          requestBody: null,
          responseHeaders: { 'content-type': 'text/event-stream' },
          withCredentials: Boolean(eventSourceInitDict?.withCredentials),
        });

        function emitEsEvent(evt) {
          const data = typeof evt.data === 'string' ? evt.data : String(evt.data ?? '');
          const eventName = evt.type || 'message';
          const eventId = evt.lastEventId || undefined;
          const rawLines = [];
          if (eventName !== 'message') rawLines.push(`event: ${eventName}`);
          if (eventId) rawLines.push(`id: ${eventId}`);
          for (const part of data.split('\n')) {
            rawLines.push(`data: ${part}`);
          }
          post('stream-event', {
            streamId,
            url: resolvedUrl,
            event: eventName,
            wireEvent: eventName,
            id: eventId,
            data,
            raw: rawLines.join('\n'),
            byteLength: data.length,
          });
        }

        origAddEventListener.call(es, 'open', () => {
          post('stream-state', {
            streamId,
            isOpen: true,
            readyState: es.readyState,
          });
        });

        origAddEventListener.call(es, 'message', emitEsEvent);

        origAddEventListener.call(es, 'error', () => {
          const closed = es.readyState === OriginalEventSource.CLOSED;
          if (closed) isClosed = true;
          post('stream-error', {
            streamId,
            readyState: es.readyState,
            closed,
            message: closed ? 'EventSource closed with error' : 'EventSource reconnecting',
          });
        });

        // Spy on custom named event listeners registered by the page
        es.addEventListener = function (type, listener, options) {
          if (typeof type === 'string' && !hookedEvents.has(type)) {
            hookedEvents.add(type);
            origAddEventListener.call(es, type, emitEsEvent);
          }
          return origAddEventListener.call(this, type, listener, options);
        };

        es.close = function () {
          if (!isClosed) {
            isClosed = true;
            post('stream-close', { streamId, reason: 'closed' });
          }
          return origClose.call(this);
        };

        return es;
      };

      WrappedEventSource.prototype = OriginalEventSource.prototype;
      WrappedEventSource.CONNECTING = OriginalEventSource.CONNECTING;
      WrappedEventSource.OPEN = OriginalEventSource.OPEN;
      WrappedEventSource.CLOSED = OriginalEventSource.CLOSED;
      Object.defineProperty(window, 'EventSource', {
        value: WrappedEventSource,
        configurable: true,
        writable: true,
      });
    }
  } catch (e) {
    post('warn', { source: 'EventSource', message: String(e) });
  }

  // ---------------------------------------------------------------------------
  // 2) fetch() + Lazy ReadableStream Body Tap
  //    Captures getReader(), pipeThrough(), pipeTo(), and for-await without
  //    locking the body prematurely or interfering with res.json() / res.text().
  // ---------------------------------------------------------------------------
  try {
    const origFetch = window.fetch;
    const origBodyDesc = Object.getOwnPropertyDescriptor(Response.prototype, 'body');

    if (typeof origFetch === 'function' && origBodyDesc && typeof origBodyDesc.get === 'function') {
      window.fetch = async function (...args) {
        const input = args[0];
        const init = args[1] || {};
        const isReqObj = typeof Request !== 'undefined' && input instanceof Request;

        const rawUrl = typeof input === 'string' ? input : input?.url || String(input || '');
        const resolvedUrl = resolveUrl(rawUrl);
        const method = String(init.method || (isReqObj ? input.method : 'GET')).toUpperCase();
        const requestHeaders = {
          ...(isReqObj ? headersToObject(input.headers) : {}),
          ...headersToObject(init.headers),
        };
        const requestBody = serializeRequestBody(init.body);
        const acceptHeader = requestHeaders['accept'] || '';
        const startedAt = Date.now();

        const res = await origFetch.apply(this, args);

        const responseHeaders = headersToObject(res.headers);
        const ct = responseHeaders['content-type'] || '';
        const hasVercelHeader =
          Boolean(responseHeaders['x-vercel-ai-data-stream']) ||
          Boolean(responseHeaders['x-vercel-ai-ui-message-stream']);
        const isDefiniteStream = DEFINITE_STREAM_CT.test(ct) || hasVercelHeader;
        const isCandidateStream = !isDefiniteStream && (CANDIDATE_STREAM_CT.test(ct) || ct === '');
        const askedForSse = /text\/event-stream/i.test(acceptHeader);

        // Surface failed SSE requests (e.g. 401/429/500) so developers see why the stream failed
        if (res.status >= 400 && (isDefiniteStream || askedForSse)) {
          const streamId = nextStreamId('fetch');
          let errorPreview = '';
          try {
            const clone = res.clone();
            const txt = await clone.text();
            errorPreview = txt.slice(0, 8192);
          } catch {}
          post('stream-open', {
            streamId,
            url: resolvedUrl,
            method,
            status: res.status,
            statusText: res.statusText || '',
            protocol: 'fetch',
            format: 'sse',
            contentType: ct,
            startedAt,
            requestHeaders,
            requestBody,
            responseHeaders,
            isError: true,
          });
          if (errorPreview) {
            post('stream-event', {
              streamId,
              url: resolvedUrl,
              event: 'error',
              wireEvent: 'error',
              data: errorPreview,
              raw: errorPreview,
              byteLength: errorPreview.length,
            });
          }
          post('stream-close', {
            streamId,
            isError: true,
            reason: `HTTP ${res.status}`,
          });
          return res;
        }

        if (!isDefiniteStream && !isCandidateStream) {
          return res;
        }

        const streamId = nextStreamId('fetch');
        let tappedBody = null;
        let origReader = null;
        let decoder = null;
        let announced = false;
        let closed = false;
        let chunkCount = 0;
        const pendingChunks = [];

        function announceOpen() {
          if (announced) return;
          announced = true;
          post('stream-open', {
            streamId,
            url: resolvedUrl,
            method,
            status: res.status,
            statusText: res.statusText || '',
            protocol: 'fetch',
            format: hasVercelHeader ? 'vercel-ai' : 'auto',
            contentType: ct,
            startedAt,
            requestHeaders,
            requestBody,
            responseHeaders,
            isError: res.status >= 400,
          });
        }

        function emitChunk(value) {
          if (!decoder) decoder = new TextDecoder('utf-8');
          let text = '';
          const bytes = chunkByteLength(value);
          if (typeof value === 'string') {
            text = value;
          } else if (value instanceof Uint8Array || ArrayBuffer.isView(value)) {
            text = decoder.decode(value, { stream: true });
          } else if (value instanceof ArrayBuffer) {
            text = decoder.decode(new Uint8Array(value), { stream: true });
          }

          chunkCount += 1;

          if (isDefiniteStream) {
            announceOpen();
            if (text || bytes > 0) {
              post('stream-chunk', { streamId, chunk: text, byteLength: bytes });
            }
            return;
          }

          // For ambiguous content types (application/json or text/plain consumed via ReadableStream):
          // only promote to a stream once wire content matches SSE, Vercel AI, or NDJSON framing.
          if (!announced) {
            pendingChunks.push({ chunk: text, byteLength: bytes });
            const combinedPreview = pendingChunks.map((p) => p.chunk).join('');
            if (looksLikeStreamText(combinedPreview)) {
              announceOpen();
              for (const p of pendingChunks) {
                post('stream-chunk', { streamId, chunk: p.chunk, byteLength: p.byteLength });
              }
              pendingChunks.length = 0;
            } else if (combinedPreview.length > 4096) {
              // Definitely not a stream; stop buffering
              pendingChunks.length = 0;
            }
          } else if (text || bytes > 0) {
            post('stream-chunk', { streamId, chunk: text, byteLength: bytes });
          }
        }

        function finishStream(err) {
          if (closed) return;
          closed = true;
          if (!announced) {
            // If it was a definite SSE stream that closed empty, still announce it
            if (isDefiniteStream) {
              announceOpen();
            } else {
              pendingChunks.length = 0;
              return;
            }
          }
          if (decoder) {
            try {
              const tail = decoder.decode();
              if (tail) {
                post('stream-chunk', { streamId, chunk: tail, byteLength: tail.length });
              }
            } catch {}
          }
          if (err) {
            post('stream-error', {
              streamId,
              closed: true,
              message: String(err?.message || err),
            });
          }
          post('stream-close', {
            streamId,
            isError: Boolean(err) || res.status >= 400,
            reason: err ? String(err?.message || err) : 'done',
          });
        }

        // Lazy body getter: never locks originalStream until consumer actually pulls!
        try {
          Object.defineProperty(res, 'body', {
            configurable: true,
            get() {
              if (tappedBody) return tappedBody;
              const originalStream = origBodyDesc.get.call(res);
              if (!originalStream) return originalStream;

              tappedBody = new ReadableStream({
                async pull(controller) {
                  if (!origReader) {
                    origReader = originalStream.getReader();
                    if (isDefiniteStream) announceOpen();
                  }
                  try {
                    const { done, value } = await origReader.read();
                    if (done) {
                      finishStream(null);
                      controller.close();
                      return;
                    }
                    emitChunk(value);
                    controller.enqueue(value);
                  } catch (err) {
                    finishStream(err);
                    controller.error(err);
                  }
                },
                cancel(reason) {
                  finishStream(null);
                  if (origReader) {
                    return origReader.cancel(reason).catch(() => {});
                  }
                  return originalStream.cancel(reason).catch(() => {});
                },
              });

              return tappedBody;
            },
          });
        } catch (e) {
          post('warn', { source: 'fetch-body-define', message: String(e) });
        }

        return res;
      };
    }
  } catch (e) {
    post('warn', { source: 'fetch-init', message: String(e) });
  }

  // ---------------------------------------------------------------------------
  // 3) Streaming XMLHttpRequest (strictly text/event-stream & NDJSON only)
  // ---------------------------------------------------------------------------
  try {
    const XHRProto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (XHRProto) {
      const origOpen = XHRProto.open;
      const origSetHeader = XHRProto.setRequestHeader;
      const origSend = XHRProto.send;
      const origAddEventListener = XHRProto.addEventListener;

      XHRProto.open = function (method, url, ...rest) {
        this.__sse_meta = {
          method: String(method || 'GET').toUpperCase(),
          url: resolveUrl(url),
          requestHeaders: {},
          requestBody: null,
        };
        return origOpen.call(this, method, url, ...rest);
      };

      XHRProto.setRequestHeader = function (name, value) {
        if (this.__sse_meta && name) {
          this.__sse_meta.requestHeaders[String(name).toLowerCase()] = String(value);
        }
        return origSetHeader.call(this, name, value);
      };

      XHRProto.send = function (body) {
        const xhr = this;
        const meta = xhr.__sse_meta;
        if (meta) {
          meta.requestBody = serializeRequestBody(body);
          const startedAt = Date.now();
          let active = false;
          let closed = false;
          let streamId = null;
          let offset = 0;

          function parseAllResponseHeaders() {
            const out = {};
            try {
              const raw = xhr.getAllResponseHeaders() || '';
              for (const line of raw.split(/\r?\n/)) {
                const idx = line.indexOf(':');
                if (idx > 0) {
                  out[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
                }
              }
            } catch {}
            return out;
          }

          function drainText() {
            if (!active) return;
            if (xhr.responseType && xhr.responseType !== 'text') return;
            let text = '';
            try {
              text = xhr.responseText || '';
            } catch {
              return;
            }
            if (text.length > offset) {
              const delta = text.slice(offset);
              offset = text.length;
              post('stream-chunk', { streamId, chunk: delta, byteLength: delta.length });
            }
          }

          origAddEventListener.call(xhr, 'readystatechange', function () {
            if (xhr.readyState === 2) {
              const ct = xhr.getResponseHeader('content-type') || '';
              if (DEFINITE_STREAM_CT.test(ct) && (!xhr.responseType || xhr.responseType === 'text')) {
                active = true;
                streamId = nextStreamId('xhr');
                post('stream-open', {
                  streamId,
                  url: meta.url,
                  method: meta.method,
                  status: xhr.status || 200,
                  statusText: xhr.statusText || '',
                  protocol: 'xhr',
                  format: 'auto',
                  contentType: ct,
                  startedAt,
                  requestHeaders: meta.requestHeaders,
                  requestBody: meta.requestBody,
                  responseHeaders: parseAllResponseHeaders(),
                  isError: xhr.status >= 400,
                });
              }
            } else if (xhr.readyState === 3) {
              drainText();
            } else if (xhr.readyState === 4) {
              drainText();
              if (active && !closed) {
                closed = true;
                post('stream-close', {
                  streamId,
                  isError: xhr.status >= 400 || xhr.status === 0,
                  reason: 'done',
                });
              }
            }
          });

          origAddEventListener.call(xhr, 'abort', function () {
            if (active && !closed) {
              closed = true;
              post('stream-close', { streamId, isError: false, reason: 'aborted' });
            }
          });

          origAddEventListener.call(xhr, 'error', function () {
            if (active && !closed) {
              closed = true;
              post('stream-error', { streamId, closed: true, message: 'XHR network error' });
              post('stream-close', { streamId, isError: true, reason: 'error' });
            }
          });
        }

        return origSend.call(this, body);
      };
    }
  } catch (e) {
    post('warn', { source: 'xhr-init', message: String(e) });
  }

  post('inject-ready', {
    href: window.location.href,
    host: window.location.host,
    pathname: window.location.pathname,
  });
})();
