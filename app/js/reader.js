// FindMyRead e-reader (static/Supabase port of reader.php).
//
// Opens an uploaded PDF or EPUB (reader.html?id=<user_library_books id>)
// in the NYPL Web Reader. There is no PHP manifest endpoint any more, so
// the Readium Webpub Manifest is built here, mirroring
// includes/webpub.php (buildWebpubManifest / parseEpub), and handed to
// the bundle as a blob: URL via window.FINDMYREAD_BOOK — the same
// contract assets/js/nypl-reader-entry.jsx expects:
//   { manifestUrl, pdfWorkerSrc, injectableStyles[],
//     initialLocator, onLocationChange }
// then the NYPL bundle mounts #nyplReader. The entry drives the
// reader's navigator to initialLocator (session hrefs) and reports
// every location change back through onLocationChange; the
// localStorage injection/poll below is only a backup (NYPL's PDF
// reader ignores persisted locations entirely, so it cannot be the
// resume mechanism).
//
// Serving: the bundle, its CSS, the PDF worker and the ReadiumCSS
// injectables ship in app/vendor/ (copied from assets/vendor/), so
// serving the app/ folder alone works; if app/vendor/ is missing the
// loader falls back to ../assets/vendor/ (repo-root serving).
//
// PDF: the reading-order href is a 4-hour Supabase signed URL.
// EPUB: the file is downloaded from Storage, unzipped with JSZip, and
// every resource gets a blob: URL; relative href/src/url() references
// inside XHTML/CSS/SVG resources are rewritten to those blob URLs.
// Known limits: scripts inside an EPUB and exotic references (e.g.
// references built at runtime, SMIL/media overlays) are not rewritten,
// chapter-to-chapter links may land on the first-pass copy of the
// target chapter (see the two-pass note below), and the whole EPUB is
// held in memory as blobs for the session.
(function () {
  'use strict';

  var AUDIO_TYPES = ['mp3', 'm4b', 'm4a'];
  var SIGNED_URL_SECONDS = 3600 * 4;

  // ---- Pure helpers (mirroring includes/webpub.php) ----------------

  // epubMimeType(): declared media-type wins, else extension map.
  function epubMimeType(path, declared) {
    if (declared) return declared;
    var ext = String(path).split('.').pop().toLowerCase();
    var map = {
      xhtml: 'application/xhtml+xml',
      html: 'text/html',
      htm: 'text/html',
      css: 'text/css',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      svg: 'image/svg+xml',
      webp: 'image/webp',
      avif: 'image/avif',
      bmp: 'image/bmp',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      mp4: 'video/mp4',
      woff: 'font/woff',
      woff2: 'font/woff2',
      ttf: 'font/ttf',
      otf: 'font/otf',
      ncx: 'application/x-dtbncx+xml',
      opf: 'application/oebps-package+xml',
      xml: 'application/xml',
      js: 'text/javascript',
      smil: 'application/smil+xml',
    };
    return map[ext] || 'application/octet-stream';
  }

  function dirOf(path) {
    var slash = String(path).lastIndexOf('/');
    return slash === -1 ? '' : String(path).slice(0, slash);
  }

  // resolveEpubPath(): resolve href against baseDir inside the zip,
  // dropping any fragment/query. Unlike the PHP version (urldecode),
  // '+' is kept literal, and a leading '/' resolves from the zip root.
  function resolveEpubPath(baseDir, href) {
    var clean = String(href == null ? '' : href).split('#')[0].split('?')[0];
    try { clean = decodeURIComponent(clean); } catch (e) { /* keep raw */ }
    var combined;
    if (clean.charAt(0) === '/') {
      combined = clean.slice(1);
    } else {
      combined = (baseDir ? baseDir + '/' : '') + clean;
    }
    var parts = [];
    combined.split('/').forEach(function (part) {
      if (part === '' || part === '.') return;
      if (part === '..') { parts.pop(); return; }
      parts.push(part);
    });
    return parts.join('/');
  }

  function fragmentOf(href) {
    var hash = String(href == null ? '' : href).indexOf('#');
    return hash === -1 ? '' : String(href).slice(hash);
  }

  // A reference we should leave alone: absolute scheme (http:, data:,
  // blob:, mailto:, ...), protocol-relative, or fragment-only.
  function isExternalRef(ref) {
    return !ref || ref.charAt(0) === '#'
      || /^[a-z][a-z0-9+.-]*:/i.test(ref)
      || ref.indexOf('//') === 0;
  }

  // Map one reference found in a resource living in baseDir to the blob
  // URL of its target (fragment kept), or null to leave it unchanged.
  function rewriteRef(ref, baseDir, blobUrls) {
    var value = String(ref == null ? '' : ref).trim().replace(/&amp;/g, '&');
    if (isExternalRef(value)) return null;
    var target = resolveEpubPath(baseDir, value);
    var blobUrl = blobUrls[target];
    if (!blobUrl) return null;
    return blobUrl + fragmentOf(value);
  }

  // Rewrite relative references in an XHTML/HTML/CSS/SVG document:
  // href/src/poster/data/background/xlink:href attributes, srcset
  // candidates, CSS url(...) and string-form @import.
  function rewriteReferences(text, baseDir, blobUrls) {
    function attr(match, name, dq, sq) {
      var value = dq !== undefined ? dq : sq;
      var quote = dq !== undefined ? '"' : "'";
      var rewritten = rewriteRef(value, baseDir, blobUrls);
      return rewritten === null ? match : name + '=' + quote + rewritten + quote;
    }
    var out = String(text)
      .replace(/\b(href|src|poster|data|background|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
        function (m, name, dq, sq) { return attr(m, name, dq, sq); })
      .replace(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, function (m, dq, sq) {
        var value = dq !== undefined ? dq : sq;
        var quote = dq !== undefined ? '"' : "'";
        if (/data:/i.test(value)) return m; // commas inside data URIs
        var candidates = value.split(',').map(function (candidate) {
          var bits = candidate.trim().split(/\s+/);
          if (!bits[0]) return candidate;
          var rewritten = rewriteRef(bits[0], baseDir, blobUrls);
          if (rewritten !== null) bits[0] = rewritten;
          return bits.join(' ');
        });
        return 'srcset=' + quote + candidates.join(', ') + quote;
      })
      .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\)/gi, function (m, dq, sq, bare) {
        var value = dq !== undefined ? dq : (sq !== undefined ? sq : bare);
        var rewritten = rewriteRef(value, baseDir, blobUrls);
        if (rewritten === null) return m;
        // Keep the original quoting: adding quotes around a bare
        // url(...) inside style="..." would break the attribute.
        // Blob URLs contain no spaces or parentheses, so bare is safe.
        var quote = dq !== undefined ? '"' : (sq !== undefined ? "'" : '');
        return 'url(' + quote + rewritten + quote + ')';
      })
      .replace(/@import\s+(?:"([^"]*)"|'([^']*)')/gi, function (m, dq, sq) {
        var rewritten = rewriteRef(dq !== undefined ? dq : sq, baseDir, blobUrls);
        if (rewritten === null) return m;
        var quote = dq !== undefined ? '"' : "'";
        return '@import ' + quote + rewritten + quote;
      });
    return out;
  }


  // ---- Reading-progress locator translation (pure) -------------------
  // NYPL persists the last location in localStorage
  // 'web-reader-locations', keyed by the manifest's
  // metadata.identifier (falling back to the manifest URL). An earlier
  // version injected/polled under our blob: manifest URL — the wrong
  // key — so nothing was saved or restored and books restarted at
  // page one. We use the identifier key, and translate locator hrefs
  // to stable ids (EPUB zip path / 'pdf') for storage and back to this
  // session's blob:/signed hrefs before mounting. The translated
  // locator is handed to the bundle as initialLocator so it can
  // navigate there explicitly; injecting it under the identifier key
  // as well lets NYPL restore it on its own when it can (EPUB only).

  function cloneJson(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  // NYPL builds locator hrefs as url.origin + url.pathname, which
  // mangles a blob: chapter URL (blob:http://host/<uuid>) into
  // http://hosthttp://host/<uuid>. Undo that so the href matches this
  // session's blob: URLs again. Normal URLs are returned unchanged.
  function normalizeSessionHref(href) {
    var match = String(href == null ? '' : href)
      .match(/^https?:\/\/[^/]+?(https?:\/\/.*)$/);
    return match ? 'blob:' + match[1] : String(href == null ? '' : href);
  }

  // Translate a locator's href through a {fromHref: toHref} map,
  // preserving any #fragment. Returns a clone, or null when the href
  // cannot be mapped (caller then skips rather than breaking restore).
  function translateLocator(locator, hrefMap) {
    if (!locator || typeof locator !== 'object' || !locator.href) return null;
    var href = normalizeSessionHref(locator.href);
    var hash = href.indexOf('#');
    var base = hash === -1 ? href : href.slice(0, hash);
    var fragment = hash === -1 ? '' : href.slice(hash);
    var mapped = hrefMap && hrefMap[base];
    if (!mapped) return null;
    var out = cloneJson(locator);
    out.href = mapped + fragment;
    delete out.savedAt;
    return out;
  }

  function locatorProgress(locator) {
    var locations = (locator && locator.locations) || {};
    var total = Number(locations.totalProgression);
    if (isFinite(total)) return Math.max(0, Math.min(1, total));
    return null;
  }

  // Percent for progress_percent: totalProgression when present; for a
  // single-item book (PDF) chapter progression IS overall progression.
  function locatorPercent(locator, singleItem) {
    var total = locatorProgress(locator);
    if (total !== null) return Math.round(total * 100);
    if (singleItem) {
      var progression = Number(((locator || {}).locations || {}).progression);
      if (isFinite(progression)) {
        return Math.round(Math.max(0, Math.min(1, progression)) * 100);
      }
    }
    return null;
  }

  function sameLocator(a, b) {
    if (!a || !b) return false;
    var la = a.locations || {};
    var lb = b.locations || {};
    return a.href === b.href
      && Number(la.progression || 0) === Number(lb.progression || 0)
      && Number(la.totalProgression || 0) === Number(lb.totalProgression || 0)
      && Number(la.position || 0) === Number(lb.position || 0);
  }

  // Guard against NYPL emitting the start location before the injected
  // restore lands: while restore is unconfirmed, an initial-looking
  // location (progress ~0) far behind the injected one is ignored for
  // a grace window; after that, genuine navigation back to the start
  // is saved normally.
  function isInitialLocation(current, injected, elapsedMs) {
    // 20s: bundle load + manifest/chapter fetch + the entry's resume
    // retries can take a while on a slow connection, and a genuine
    // return to the start inside the window is only delayed — the
    // next poll after it expires saves it.
    if (!injected || elapsedMs > 20000) return false;
    var currentTotal = locatorProgress(current);
    var injectedTotal = locatorProgress(injected);
    if (currentTotal === null || injectedTotal === null) return false;
    return currentTotal <= 0.001 && injectedTotal > 0.01;
  }

  // The localStorage key NYPL uses for a book's saved location: the
  // manifest identifier when present, else the manifest URL.
  function nyplLocationKey(manifest, fallbackUrl) {
    var id = manifest && manifest.metadata && manifest.metadata.identifier;
    return id ? String(id) : fallbackUrl;
  }

  // Drop stale entries keyed by old blob: manifest URLs (written by
  // the earlier wrong-key version) so storage doesn't grow forever.
  function pruneBlobLocationKeys(all) {
    if (!all || typeof all !== 'object') return {};
    Object.keys(all).forEach(function (key) {
      if (key.indexOf('blob:') === 0) delete all[key];
    });
    return all;
  }

  // Exported only so the pure helpers can be unit-tested under Node;
  // in the browser `module` is undefined and this is skipped.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      epubMimeType: epubMimeType,
      resolveEpubPath: resolveEpubPath,
      rewriteReferences: rewriteReferences,
      normalizeSessionHref: normalizeSessionHref,
      translateLocator: translateLocator,
      locatorProgress: locatorProgress,
      locatorPercent: locatorPercent,
      sameLocator: sameLocator,
      isInitialLocation: isInitialLocation,
      nyplLocationKey: nyplLocationKey,
      pruneBlobLocationKeys: pruneBlobLocationKeys,
    };
    return;
  }

  // ---- Page ---------------------------------------------------------

  var FMR = window.FMR;
  var loadingEl = document.getElementById('readerLoading');

  function setLoading(message) {
    if (loadingEl) loadingEl.textContent = message;
  }

  function showError(message) {
    var host = document.getElementById('nyplReader');
    if (!host) return;
    host.innerHTML =
      '<div style="max-width:520px;margin:12vh auto 0;padding:1.6rem;text-align:center;' +
      'background:#1e212b;border:1px solid #3a3f4f;border-radius:1rem;color:#f5efe4;">' +
      '<i class="fas fa-triangle-exclamation" style="font-size:2rem;color:#f59e0b;"></i>' +
      '<h1 style="font-size:1.25rem;margin:0.9rem 0 0.5rem;">Could not open this book</h1>' +
      '<p style="color:#b6bcc7;margin:0 0 1.2rem;">' + FMR.esc(message) + '</p>' +
      '<button type="button" id="readerRetry" style="background:#f59e0b;border:none;' +
      'color:#241a05;font:inherit;font-weight:600;border-radius:0.55rem;' +
      'padding:0.6rem 1.1rem;cursor:pointer;">Try again</button>' +
      '<a href="my-library.html?shelf=uploads" style="color:#fdba74;margin-left:1rem;">' +
      'Back to My Library</a></div>';
    var retry = document.getElementById('readerRetry');
    if (retry) retry.addEventListener('click', function () { window.location.reload(); });
  }

  var vendorBase = null;
  function resolveVendorBase() {
    if (vendorBase) return Promise.resolve(vendorBase);
    // Prefer the self-contained copy in app/vendor/; fall back to the
    // PHP app's ../assets/vendor/ when serving the repo root.
    return fetch('vendor/nypl-reader.js', { method: 'HEAD' })
      .then(function (res) { vendorBase = res.ok ? 'vendor/' : '../assets/vendor/'; })
      .catch(function () { vendorBase = '../assets/vendor/'; })
      .then(function () { return vendorBase; });
  }
  function vendorUrl(relativePath) {
    // Absolute URL: the NYPL reader (and the iframe it renders chapters
    // in) does not reliably resolve relative URLs — same reason
    // reader.php built absolute URLs.
    return new URL((vendorBase || 'vendor/') + relativePath, window.location.href).href;
  }

  function paintTopbar(book, downloadUrl) {
    document.title = book.title + ' - FindMyRead Reader';
    document.getElementById('readerTitle').textContent = book.title;
    if (book.author) {
      var authorEl = document.getElementById('readerAuthor');
      authorEl.textContent = 'by ' + book.author;
      authorEl.hidden = false;
    }
    paintProgress(book.progress_percent);
    var badge = document.getElementById('formatBadge');
    badge.textContent = String(book.file_type || '').toUpperCase();
    badge.hidden = false;
    if (downloadUrl) {
      var link = document.getElementById('downloadLink');
      link.href = downloadUrl;
      link.download = book.title + '.' + String(book.file_type || '').toLowerCase();
      link.hidden = false;
    }
  }

  var currentChapterTitle = '';
  function paintProgress(percent, chapterTitle) {
    var el = document.getElementById('readerProgress');
    if (!el) return;
    if (chapterTitle) currentChapterTitle = chapterTitle;
    var value = Math.round(Number(percent) || 0);
    var label = currentChapterTitle
      ? currentChapterTitle + (value > 0 ? ' · ' + value + '% read' : '')
      : (value > 0 ? value + '% read' : '');
    if (label) {
      el.textContent = label;
      el.title = label;
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  // Manifest fields mirror buildWebpubManifest() in includes/webpub.php.
  // The self link points at this page: the manifest itself is a blob:
  // URL, which cannot contain its own address.
  function baseManifest(book, language, conformsTo) {
    var metadata = {
      title: book.title,
      identifier: 'urn:findmyread:upload:' + book.id,
      language: language || 'en',
      conformsTo: conformsTo,
    };
    if (book.author) metadata.author = book.author;
    return {
      '@context': 'https://readium.org/webpub-manifest/context.jsonld',
      metadata: metadata,
      links: [{
        rel: 'self',
        href: window.location.href.split('#')[0],
        type: 'application/webpub+json',
      }],
    };
  }

  function buildPdfManifest(book, signedUrl) {
    var manifest = baseManifest(
      book, 'en', 'http://librarysimplified.org/terms/profiles/pdf');
    manifest.readingOrder = [{
      href: signedUrl,
      type: 'application/pdf',
      title: book.title,
    }];
    manifest.toc = [{ href: signedUrl, title: book.title }];
    return {
      manifest: manifest,
      sessionToStable: mapOf([[signedUrl, 'pdf']]),
      stableToSession: mapOf([['pdf', signedUrl]]),
    };
  }

  function mapOf(pairs) {
    var map = {};
    pairs.forEach(function (pair) { if (pair[0]) map[pair[0]] = pair[1]; });
    return map;
  }

  // ---- EPUB parsing (container -> OPF -> spine/TOC, as parseEpub) --

  function parseXml(text, what) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) {
      throw new Error('This EPUB has a broken ' + what + ' and cannot be opened.');
    }
    return doc;
  }

  // Namespace-agnostic element lookup by local name.
  function elementsByLocalName(root, localName) {
    var all = root.getElementsByTagName('*');
    var found = [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].localName === localName) found.push(all[i]);
    }
    return found;
  }

  function childElements(el, localName) {
    var found = [];
    for (var i = 0; i < el.childNodes.length; i++) {
      var node = el.childNodes[i];
      if (node.nodeType === 1 && node.localName === localName) found.push(node);
    }
    return found;
  }

  function cleanText(el) {
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  // parseEpubNav(): EPUB 3 nav document (epub:type="toc"), nested ol/li/a.
  function parseEpubNav(text, baseDir) {
    var doc;
    try {
      doc = parseXml(text, 'navigation document');
    } catch (e) {
      // Some nav docs use HTML entities that strict XML rejects.
      doc = new DOMParser().parseFromString(text, 'text/html');
    }
    var navs = elementsByLocalName(doc, 'nav');
    var tocNav = null;
    navs.forEach(function (nav) {
      var type = nav.getAttribute('epub:type')
        || nav.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '';
      if (!tocNav && (' ' + type + ' ').indexOf(' toc ') !== -1) tocNav = nav;
    });
    var nav = tocNav || navs[0];
    if (!nav) return [];
    var lists = childElements(nav, 'ol');
    if (!lists.length) lists = elementsByLocalName(nav, 'ol');
    if (!lists.length) return [];
    return parseNavList(lists[0], baseDir);
  }

  function parseNavList(ol, baseDir) {
    var entries = [];
    childElements(ol, 'li').forEach(function (li) {
      var subLists = childElements(li, 'ol');
      var children = subLists.length ? parseNavList(subLists[0], baseDir) : [];
      var links = childElements(li, 'a');
      var href = links.length ? links[0].getAttribute('href') : null;
      var title = links.length ? cleanText(links[0]) : '';
      if (href && title) {
        entries.push({
          title: title,
          path: resolveEpubPath(baseDir, href),
          fragment: fragmentOf(href),
          children: children,
        });
      } else {
        // Heading-only item (<span> with a sub-list): keep its children
        // rather than dropping that whole section of the TOC.
        entries = entries.concat(children);
      }
    });
    return entries;
  }

  // parseEpubNcx(): EPUB 2 NCX navMap/navPoint fallback.
  function parseEpubNcx(text, baseDir) {
    var doc = parseXml(text, 'table of contents');
    var maps = elementsByLocalName(doc, 'navMap');
    if (!maps.length) return [];
    return parseNcxPoints(childElements(maps[0], 'navPoint'), baseDir);
  }

  function parseNcxPoints(points, baseDir) {
    var entries = [];
    points.forEach(function (point) {
      var labels = childElements(point, 'navLabel');
      var texts = labels.length ? childElements(labels[0], 'text') : [];
      var contents = childElements(point, 'content');
      if (!texts.length || !contents.length) return;
      var src = contents[0].getAttribute('src') || '';
      entries.push({
        title: cleanText(texts[0]),
        path: resolveEpubPath(baseDir, src),
        fragment: fragmentOf(src),
        children: parseNcxPoints(childElements(point, 'navPoint'), baseDir),
      });
    });
    return entries;
  }

  // Download + unzip the EPUB, create a blob URL for every manifest
  // item (plus any undeclared files, so references to them still
  // rewrite), and build the manifest. Returns the manifest object.
  async function buildEpubManifest(book) {
    if (!window.JSZip) {
      throw new Error('The EPUB reader library failed to load. Check your connection and try again.');
    }
    setLoading('Downloading your EPUB…');
    var download = await FMR.sb.storage.from('library-files').download(book.storage_path);
    if (download.error || !download.data) {
      throw new Error('Could not download this EPUB from your library'
        + (download.error ? ': ' + download.error.message : '.'));
    }

    setLoading('Opening your EPUB…');
    var zip;
    try {
      zip = await window.JSZip.loadAsync(download.data);
    } catch (e) {
      throw new Error('This file is not a readable EPUB (it may be damaged).');
    }

    // Zip entries by normalized path ("./x" and "x" are the same file).
    var zipFiles = {};
    Object.keys(zip.files).forEach(function (name) {
      var entry = zip.files[name];
      if (entry.dir) return;
      zipFiles[resolveEpubPath('', name)] = entry;
    });
    function zipText(path) {
      var entry = zipFiles[path];
      return entry ? entry.async('text') : Promise.resolve(null);
    }

    var containerXml = await zipText('META-INF/container.xml');
    if (containerXml === null) {
      throw new Error('This EPUB is missing META-INF/container.xml and cannot be opened.');
    }
    var rootFiles = elementsByLocalName(parseXml(containerXml, 'container file'), 'rootfile');
    var opfPath = rootFiles.length && rootFiles[0].getAttribute('full-path');
    if (!opfPath) throw new Error('This EPUB does not declare a package document.');
    opfPath = resolveEpubPath('', opfPath);
    var opfXml = await zipText(opfPath);
    if (opfXml === null) throw new Error('This EPUB is missing its package document (' + opfPath + ').');
    var opf = parseXml(opfXml, 'package document');
    var opfDir = dirOf(opfPath);

    // OPF metadata (dc:title / dc:creator / dc:language).
    var epubMeta = {};
    var metadataEls = elementsByLocalName(opf, 'metadata');
    if (metadataEls.length) {
      ['title', 'creator', 'language'].forEach(function (field) {
        var nodes = elementsByLocalName(metadataEls[0], field);
        if (nodes.length && cleanText(nodes[0])) epubMeta[field] = cleanText(nodes[0]);
      });
    }

    // Manifest items by id; remember nav / NCX documents.
    var itemsById = {};
    var manifestItems = [];
    var navPath = null;
    var ncxPath = null;
    elementsByLocalName(opf, 'item').forEach(function (item) {
      var href = item.getAttribute('href');
      if (!href) return;
      var path = resolveEpubPath(opfDir, href);
      var properties = item.getAttribute('properties') || '';
      var entry = {
        id: item.getAttribute('id'),
        path: path,
        type: epubMimeType(path, item.getAttribute('media-type')),
        properties: properties,
      };
      if (entry.id) itemsById[entry.id] = entry;
      manifestItems.push(entry);
      if ((' ' + properties + ' ').indexOf(' nav ') !== -1) navPath = path;
      if (entry.type === 'application/x-dtbncx+xml') ncxPath = path;
    });

    // Spine = reading order, skipping linear="no".
    var spineEls = elementsByLocalName(opf, 'spine');
    if (spineEls.length) {
      var tocId = spineEls[0].getAttribute('toc');
      if (tocId && itemsById[tocId]) ncxPath = itemsById[tocId].path;
    }
    var spine = [];
    elementsByLocalName(opf, 'itemref').forEach(function (ref) {
      if (ref.getAttribute('linear') === 'no') return;
      var item = itemsById[ref.getAttribute('idref')];
      if (item) spine.push(item);
    });
    if (!spine.length) throw new Error('This EPUB has an empty reading order and cannot be opened.');

    // Table of contents: nav document first, NCX fallback.
    var toc = [];
    if (navPath) {
      var navXml = await zipText(navPath);
      if (navXml !== null) {
        try { toc = parseEpubNav(navXml, dirOf(navPath)); } catch (e) { toc = []; }
      }
    }
    if (!toc.length && ncxPath) {
      var ncxXml = await zipText(ncxPath);
      if (ncxXml !== null) {
        try { toc = parseEpubNcx(ncxXml, dirOf(ncxPath)); } catch (e) { toc = []; }
      }
    }

    // Every file that may need a blob URL: all manifest items, plus
    // undeclared zip files (sloppy EPUBs reference images that are not
    // in the manifest) — those are rewrite targets only, never listed
    // in the manifest's resources.
    var resourcesByPath = {};
    manifestItems.forEach(function (item) {
      if (!resourcesByPath[item.path]) resourcesByPath[item.path] = item;
    });
    Object.keys(zipFiles).forEach(function (path) {
      if (resourcesByPath[path]) return;
      if (path === 'mimetype' || path.indexOf('META-INF/') === 0 || path === opfPath) return;
      resourcesByPath[path] = { path: path, type: epubMimeType(path), undeclared: true };
    });

    var missingSpine = spine.filter(function (item) { return !zipFiles[item.path]; });
    if (missingSpine.length) {
      throw new Error('This EPUB is missing chapter files (e.g. ' + missingSpine[0].path + ').');
    }

    setLoading('Preparing chapters…');
    var blobUrls = {};
    var textCache = {};

    function isChapter(item) {
      return item.type === 'application/xhtml+xml' || item.type === 'text/html';
    }
    function isStyleLike(item) {
      return item.type === 'text/css' || item.type === 'image/svg+xml';
    }
    function blobType(item) {
      var textual = isChapter(item) || isStyleLike(item)
        || item.type === 'application/x-dtbncx+xml' || item.type === 'application/xml';
      return textual ? item.type + ';charset=utf-8' : item.type;
    }

    async function makeBlobUrl(item, rewrite) {
      var entry = zipFiles[item.path];
      if (!entry) return null;
      if (rewrite) {
        if (textCache[item.path] === undefined) {
          textCache[item.path] = await entry.async('text');
        }
        var text = rewriteReferences(textCache[item.path], dirOf(item.path), blobUrls);
        return URL.createObjectURL(new Blob([text], { type: blobType(item) }));
      }
      var buffer = await entry.async('arraybuffer');
      return URL.createObjectURL(new Blob([buffer], { type: blobType(item) }));
    }

    // Dependency-safe order: binary assets first (images, fonts,
    // audio), then CSS/SVG (which reference those assets and each
    // other via @import), then chapters (which reference everything,
    // including each other). Text groups run twice: the first pass
    // creates every blob URL, the second rewrites from the original
    // text with the complete map so cross-references resolve too.
    // First-pass URLs are deliberately NOT revoked: a chapter
    // rewritten early in pass two links to the first-pass URL of a
    // chapter processed later in that pass (blob contents are
    // immutable, so mutually-linking chapters cannot all reference
    // each other's final URLs). Keeping both generations alive makes
    // those links land on a fully asset-rewritten copy; only that
    // copy's own chapter-to-chapter links may be stale. The extra
    // blobs are freed when the page unloads.
    var allItems = Object.keys(resourcesByPath).map(function (path) {
      return resourcesByPath[path];
    });
    var groups = [
      { items: allItems.filter(function (i) { return !isChapter(i) && !isStyleLike(i); }), rewrite: false, passes: 1 },
      { items: allItems.filter(isStyleLike), rewrite: true, passes: 2 },
      { items: allItems.filter(isChapter), rewrite: true, passes: 2 },
    ];
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      for (var pass = 0; pass < group.passes; pass++) {
        for (var i = 0; i < group.items.length; i++) {
          var item = group.items[i];
          var url = await makeBlobUrl(item, group.rewrite);
          if (!url) continue; // declared but absent from the zip: skip
          blobUrls[item.path] = url;
        }
      }
    }

    // Chapter titles from the TOC, first entry per path (as in PHP).
    var tocTitles = {};
    (function collectTitles(entries) {
      entries.forEach(function (entry) {
        if (!tocTitles[entry.path]) tocTitles[entry.path] = entry.title;
        collectTitles(entry.children || []);
      });
    })(toc);

    var spinePaths = {};
    var readingOrder = spine.map(function (item) {
      spinePaths[item.path] = true;
      var link = { href: blobUrls[item.path], type: item.type };
      if (tocTitles[item.path]) link.title = tocTitles[item.path];
      return link;
    });

    var seenResource = {};
    var resources = [];
    manifestItems.forEach(function (item) {
      if (spinePaths[item.path] || seenResource[item.path] || !blobUrls[item.path]) return;
      seenResource[item.path] = true;
      resources.push({ href: blobUrls[item.path], type: item.type });
    });

    function tocLinks(entries) {
      var links = [];
      entries.forEach(function (entry) {
        var children = tocLinks(entry.children || []);
        if (blobUrls[entry.path]) {
          var link = { href: blobUrls[entry.path] + entry.fragment, title: entry.title };
          if (children.length) link.children = children;
          links.push(link);
        } else {
          links = links.concat(children); // unresolvable entry: keep children
        }
      });
      return links;
    }

    var displayBook = {
      id: book.id,
      title: book.title || epubMeta.title || 'Untitled',
      author: book.author || epubMeta.creator || '',
    };
    var manifest = baseManifest(
      displayBook, epubMeta.language, 'https://readium.org/webpub-manifest/profiles/epub');
    manifest.readingOrder = readingOrder;
    manifest.resources = resources;
    var tocManifest = tocLinks(toc);
    if (tocManifest.length) manifest.toc = tocManifest;
    // Stable href ids for progress: the chapter's path inside the EPUB
    // zip survives across sessions; its blob: URL does not.
    var sessionToStable = {};
    var stableToSession = {};
    spine.forEach(function (item) {
      if (!blobUrls[item.path]) return;
      sessionToStable[blobUrls[item.path]] = item.path;
      stableToSession[item.path] = blobUrls[item.path];
    });
    return {
      manifest: manifest,
      sessionToStable: sessionToStable,
      stableToSession: stableToSession,
    };
  }


  // ---- Progress tracking / resume ------------------------------------
  // Saved locator lives in user_library_books.reading_locator (jsonb,
  // stable hrefs) with a per-book localStorage fallback that also
  // covers pre-migration databases and offline saves. Whichever copy
  // has the newer savedAt wins.

  var NYPL_LOCATIONS_KEY = 'web-reader-locations';

  function ownLocatorKey(bookId) { return 'fmr-reader-locator-' + bookId; }

  function readLocalLocator(bookId) {
    try {
      var raw = window.localStorage.getItem(ownLocatorKey(bookId));
      var parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.location) return parsed; // {savedAt, location}
      if (parsed && parsed.href) return { savedAt: 0, location: parsed };
    } catch (e) { /* storage unavailable: DB copy still works */ }
    return null;
  }

  function writeLocalLocator(bookId, stableLocator) {
    try {
      window.localStorage.setItem(ownLocatorKey(bookId), JSON.stringify({
        savedAt: Date.now(),
        location: stableLocator,
      }));
    } catch (e) { /* non-fatal */ }
  }

  function pickSavedLocator(book) {
    var local = readLocalLocator(book.id);
    var db = null;
    if (book.reading_locator && book.reading_locator.href) {
      db = {
        savedAt: Number(book.reading_locator.savedAt) || 0,
        location: book.reading_locator,
      };
    }
    if (local && db) return local.savedAt > db.savedAt ? local : db;
    return local || db;
  }

  // Seed NYPL's own storage under the manifest identifier key so the
  // bundle restores the position on mount. Other books' entries are
  // kept; stale blob:-keyed entries are pruned.
  function injectSavedLocation(locationKey, sessionLocator) {
    var all = {};
    try {
      all = JSON.parse(window.localStorage.getItem(NYPL_LOCATIONS_KEY) || '{}') || {};
    } catch (e) { all = {}; }
    pruneBlobLocationKeys(all);
    if (sessionLocator) {
      all[locationKey] = { createdAt: Date.now(), location: sessionLocator };
    }
    try {
      window.localStorage.setItem(NYPL_LOCATIONS_KEY, JSON.stringify(all));
    } catch (e) { /* reader still opens, just at the start */ }
  }

  function readNyplLocation(locationKey) {
    try {
      var all = JSON.parse(window.localStorage.getItem(NYPL_LOCATIONS_KEY) || '{}');
      var entry = all && all[locationKey];
      return (entry && entry.location) || null;
    } catch (e) {
      return null;
    }
  }

  // Feed locations from the bundle's onLocationChange callback (the
  // primary path — the only one that works for PDFs) and, as a
  // backup, poll NYPL's persisted location. Either way: translate to
  // stable hrefs, save locally at once and to Supabase debounced
  // (immediately on flush).
  function startProgressTracker(book, locationKey, built, injectedStable) {
    var singleItem = Object.keys(built.stableToSession).length <= 1;
    var lastSaved = injectedStable || null;
    var restoreConfirmed = !injectedStable;
    var startedAt = Date.now();
    var pendingStable = null;
    var debounceTimer = null;
    var locatorColumnMissing = false;
    var favoriteColumnMissing = false;
    var finishedToastShown = FMR.uploadStatus(book) === 'read';
    // Session href -> chapter title, for the topbar label.
    var chapterTitles = {};
    ((built.manifest && built.manifest.readingOrder) || []).forEach(function (link) {
      if (link && link.href && link.title) {
        chapterTitles[String(link.href).split('#')[0]] = link.title;
      }
    });

    function saveToDatabase(stableLocator) {
      var percent = locatorPercent(stableLocator, singleItem);
      var patch = { last_read_at: new Date().toISOString() };
      if (!locatorColumnMissing) {
        patch.reading_locator = Object.assign(
          {}, stableLocator, { savedAt: Date.now() });
      }
      if (percent !== null) patch.progress_percent = percent;
      if (percent !== null && percent >= 99) {
        patch.reading_status = 'read';
        patch.progress_percent = 100;
        patch.finished_at = book.finished_at || new Date().toISOString();
      } else if (percent !== null && percent > 0
          && FMR.uploadStatus(book) === 'want_to_read') {
        patch.reading_status = 'currently_reading';
      }
      // Preserve a legacy favorite into the is_favorite flag.
      if (patch.reading_status && book.reading_status === 'favorites'
          && !favoriteColumnMissing) {
        patch.is_favorite = true;
      }
      Object.keys(patch).forEach(function (key) { book[key] = patch[key]; });
      if (percent !== null) paintProgress(patch.progress_percent);
      if (percent !== null && percent >= 99 && !finishedToastShown) {
        finishedToastShown = true;
        FMR.toast('You finished "' + book.title + '" — marked as Finished. 🎉',
          'success');
      }

      function attempt(currentPatch) {
        return FMR.sb.from('user_library_books')
          .update(currentPatch).eq('id', book.id)
          .then(function (res) {
            if (res && res.error) {
              var message = String(res.error.message || '');
              // Pre-migration database: drop the unknown column and
              // retry; progress still saves via progress_percent and
              // the localStorage locator fallback.
              if (currentPatch.reading_locator
                  && message.indexOf('reading_locator') !== -1) {
                locatorColumnMissing = true;
                var retry = Object.assign({}, currentPatch);
                delete retry.reading_locator;
                return attempt(retry);
              }
              if (currentPatch.is_favorite
                  && message.indexOf('is_favorite') !== -1) {
                favoriteColumnMissing = true;
                var retryFav = Object.assign({}, currentPatch);
                delete retryFav.is_favorite;
                return attempt(retryFav);
              }
              if (window.console) console.error(res.error);
            }
            return res;
          }, function (error) {
            if (window.console) console.error(error);
          });
      }
      return attempt(patch);
    }

    function scheduleSave(stableLocator) {
      pendingStable = stableLocator;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(flush, 1500);
    }

    function flush() {
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      tick();
      if (pendingStable) {
        var toSave = pendingStable;
        pendingStable = null;
        saveToDatabase(toSave);
      }
    }

    function tick() {
      handleLocation(readNyplLocation(locationKey));
    }

    function handleLocation(sessionLocator) {
      if (!sessionLocator) return;
      var chapterTitle = chapterTitles[
        String(sessionLocator.href || '').split('#')[0]];
      if (chapterTitle && chapterTitle !== book.title) {
        paintProgress(book.progress_percent, chapterTitle);
      }
      var stable = translateLocator(sessionLocator, built.sessionToStable);
      if (!stable) return; // unmappable href: keep last good save
      if (lastSaved && sameLocator(stable, lastSaved)) {
        restoreConfirmed = true;
        return;
      }
      if (!restoreConfirmed
          && isInitialLocation(stable, injectedStable, Date.now() - startedAt)) {
        return; // NYPL start location before restore landed: ignore
      }
      restoreConfirmed = true;
      lastSaved = stable;
      writeLocalLocator(book.id, stable);
      scheduleSave(stable);
    }

    var pollTimer = window.setInterval(tick, 2000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flush();
    });
    window.addEventListener('pagehide', flush);
    return { tick: tick, handleLocation: handleLocation, flush: flush, stop: function () {
      window.clearInterval(pollTimer);
    } };
  }

  // ---- Mount the NYPL reader ----------------------------------------

  async function mountReader(book, built) {
    await resolveVendorBase();
    var manifestUrl = URL.createObjectURL(new Blob(
      [JSON.stringify(built.manifest)], { type: 'application/webpub+json' }));

    // Resume: translate the saved locator to this session's hrefs and
    // seed NYPL's storage before the bundle loads.
    var saved = pickSavedLocator(book);
    var injectedStable = saved ? cloneJson(saved.location) : null;
    if (injectedStable) delete injectedStable.savedAt;
    var sessionLocator = injectedStable
      ? translateLocator(injectedStable, built.stableToSession)
      : null;
    if (injectedStable && !sessionLocator) {
      // Saved chapter no longer maps (file replaced?): open at the
      // start rather than handing NYPL a locator it cannot resolve.
      injectedStable = null;
    }
    var locationKey = nyplLocationKey(built.manifest, manifestUrl);
    injectSavedLocation(locationKey, sessionLocator);
    // NYPL's HTML reader mirrors its location into a ?location= query
    // param (with last session's dead blob: hrefs) and, on load, a
    // valid query location overrides the persisted one. Drop any
    // stale param before the bundle loads so it cannot fight the
    // resume; the reader will write a fresh one as it navigates.
    try {
      var pageUrl = new URL(window.location.href);
      if (pageUrl.searchParams.has('location')) {
        pageUrl.searchParams.delete('location');
        window.history.replaceState({}, '', pageUrl);
      }
    } catch (e) { /* non-fatal: initialLocator still drives resume */ }
    if (sessionLocator) {
      var savedPercent = locatorPercent(
        sessionLocator, Object.keys(built.stableToSession).length <= 1);
      if (savedPercent !== null) paintProgress(savedPercent);
    }
    var tracker = startProgressTracker(book, locationKey, built, injectedStable);

    // Defined before the bundle script is appended below, so the
    // entry can navigate to initialLocator and report locations from
    // its first render.
    window.FINDMYREAD_BOOK = {
      id: book.id,
      manifestUrl: manifestUrl,
      initialLocator: sessionLocator,
      onLocationChange: function (locator) { tracker.handleLocation(locator); },
      pdfWorkerSrc: vendorUrl('pdf.worker.min.mjs'),
      injectableStyles: [
        vendorUrl('readium/ReadiumCSS-before.css'),
        vendorUrl('readium/ReadiumCSS-default.css'),
        vendorUrl('readium/ReadiumCSS-after.css'),
      ],
    };

    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = vendorUrl('nypl-reader.css');
    document.head.appendChild(css);

    setLoading('Opening your book in the NYPL Web Reader…');
    var script = document.createElement('script');
    script.src = vendorUrl('nypl-reader.js');
    script.onerror = function () {
      showError('The NYPL Web Reader bundle could not be loaded. '
        + 'Make sure the app/vendor/ folder is served together with the rest of app/.');
    };
    document.body.appendChild(script);
  }

  // ---- Main -----------------------------------------------------------

  async function main() {
    if (!FMR || !FMR.sb) {
      showError('Supabase is not connected yet. Finish the setup in app/js/config.js, then reload.');
      return;
    }
    var user = await FMR.requireAuth();
    if (!user) return; // requireAuth is redirecting to login.html

    var id = FMR.qs('id');
    if (!id) {
      showError('No book was specified. Open a book from My Library.');
      return;
    }

    // Row Level Security limits this to the signed-in user's own books.
    var result = await FMR.sb.from('user_library_books').select('*')
      .eq('id', id).maybeSingle();
    if (result.error) throw new Error(result.error.message);
    var book = result.data;
    if (!book) {
      showError('That book is not in your library.');
      return;
    }

    var fileType = String(book.file_type || '').toLowerCase();
    if (AUDIO_TYPES.indexOf(fileType) !== -1) {
      window.location.href = 'listen.html?id=' + encodeURIComponent(book.id);
      return;
    }
    if (fileType !== 'pdf' && fileType !== 'epub') {
      showError('Books of type "' + fileType + '" cannot be opened in the reader.');
      return;
    }
    if (!book.storage_path) {
      showError('This book has no uploaded file attached.');
      return;
    }

    // Opening the book counts as reading it (as in reader.php).
    FMR.sb.from('user_library_books')
      .update({ last_read_at: new Date().toISOString() })
      .eq('id', book.id)
      .then(function () {}, function () { /* non-fatal */ });

    var downloadUrl = await FMR.signedUrl('library-files', book.storage_path, SIGNED_URL_SECONDS);
    paintTopbar(book, downloadUrl);

    var built;
    if (fileType === 'pdf') {
      if (!downloadUrl) {
        throw new Error('Could not create a download link for this PDF. Try again in a moment.');
      }
      built = buildPdfManifest(book, downloadUrl);
    } else {
      built = await buildEpubManifest(book);
    }
    mountReader(book, built);
  }

  main().catch(function (error) {
    if (window.console) console.error(error);
    showError((error && error.message) || 'Something went wrong while opening this book.');
  });
})();
