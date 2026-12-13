// ============================================================
// Map
// ============================================================
var map = L.map('map').setView([0, 0], 2);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
}).addTo(map);

var EARTH_RADIUS = 6378137; // metres

var userMarker = null;
var userPosition = null;
var routeLine = null;

// ============================================================
// Bottom sheet UI
// ============================================================
var sheet = document.getElementById('sheet');
var sheetToggle = document.getElementById('sheet-toggle');

function setSheetOpen(open) {
    sheet.classList.toggle('expanded', open);
    document.body.classList.toggle('sheet-open', open);
    sheetToggle.setAttribute('aria-expanded', String(open));
}
sheetToggle.addEventListener('click', function () {
    setSheetOpen(!sheet.classList.contains('expanded'));
});

// ============================================================
// Position
// ============================================================
function setUserPosition(latlng) {
    userPosition = L.latLng(latlng.lat, latlng.lng);
    if (!userMarker) {
        userMarker = L.marker(userPosition, { draggable: true }).addTo(map);
        userMarker.on('dragend', function (e) {
            setUserPosition(e.target.getLatLng());
        });
    } else {
        userMarker.setLatLng(userPosition);
    }
}

function locateUser() {
    if (!navigator.geolocation) {
        alert('Geolocation is not supported by this browser.');
        return;
    }
    var btn = document.getElementById('gps-button');
    btn.disabled = true;
    navigator.geolocation.getCurrentPosition(function (pos) {
        btn.disabled = false;
        setUserPosition(L.latLng(pos.coords.latitude, pos.coords.longitude));
        map.setView(userPosition, 16);
    }, function (err) {
        btn.disabled = false;
        alert('Geolocation failed: ' + err.message);
    }, { enableHighAccuracy: true, timeout: 10000 });
}

// ============================================================
// Geometry
// ============================================================
function moveByBearing(start, bearingDeg, distanceM) {
    var latRad = start.lat * Math.PI / 180;
    var brng = bearingDeg * Math.PI / 180;
    var dLat = (distanceM * Math.cos(brng)) / EARTH_RADIUS;
    var cosLat = Math.cos(latRad);
    var dLng = Math.abs(cosLat) < 1e-9
        ? 0
        : (distanceM * Math.sin(brng)) / (EARTH_RADIUS * cosLat);
    return L.latLng(
        start.lat + dLat * 180 / Math.PI,
        start.lng + dLng * 180 / Math.PI
    );
}

// Initial bearing from a → b. 0° = north, 90° = east.
function bearingBetween(a, b) {
    var lat1 = a.lat * Math.PI / 180;
    var lat2 = b.lat * Math.PI / 180;
    var dLng = (b.lng - a.lng) * Math.PI / 180;
    var y = Math.sin(dLng) * Math.cos(lat2);
    var x = Math.cos(lat1) * Math.sin(lat2)
          - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// ============================================================
// Forward mode
// ============================================================
function plotRouteFromInput() {
    var stride = parseFloat(document.getElementById('stride').value);
    if (!isFinite(stride) || stride <= 0) {
        alert('Please enter a valid step length (m).');
        return;
    }

    var raw = document.getElementById('route-steps').value;
    var lines = raw.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length === 0) {
        alert('Please enter at least one "bearing,steps" line.');
        return;
    }

    var start = userPosition || map.getCenter();
    var current = L.latLng(start.lat, start.lng);
    var bearing = 0;
    var totalSteps = 0;
    var latlngs = [current];
    var skipped = [];

    lines.forEach(function (line, i) {
        var parts = line.split(/[,;\s]+/);
        if (parts.length < 2) { skipped.push(i + 1); return; }

        var angle = parseFloat(parts[0]);
        var steps = parseFloat(parts[1]);
        if (!isFinite(angle) || !isFinite(steps) || steps <= 0) {
            skipped.push(i + 1);
            return;
        }

        totalSteps += steps;
        bearing = angle;                                   // ABSOLUTE heading
        current = moveByBearing(current, bearing, steps * stride);
        latlngs.push(current);
    });

    if (skipped.length) {
        console.warn('Skipped invalid line(s):', skipped.join(', '));
    }

    if (latlngs.length < 2) {
        alert('No valid "bearing,steps" lines found.');
        return;
    }

    if (routeLine) map.removeLayer(routeLine);
    routeLine = L.polyline(latlngs, {
        color: '#dc2626', weight: 5, opacity: 0.9, lineJoin: 'round'
    }).addTo(map);

    setSheetOpen(false);
    map.invalidateSize();
    map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });

    document.getElementById('total-distance').textContent =
        calculateTotalDistance(latlngs).toFixed(1);
    document.getElementById('total-steps').textContent = totalSteps;
}

function calculateTotalDistance(latlngs) {
    var total = 0;
    for (var i = 1; i < latlngs.length; i++) {
        total += latlngs[i - 1].distanceTo(latlngs[i]);
    }
    return total;
}

function clearRoute() {
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    document.getElementById('total-distance').textContent = '0';
    document.getElementById('total-steps').textContent = '0';
}

// ============================================================
// Reverse mode — pick points, derive bearing + steps
// ============================================================
var reverseMode = false;
var pickedPoints = [];   // L.LatLng[]
var pickMarkers = [];    // L.CircleMarker[]
var pickLine = null;     // L.Polyline preview

var pickToolbar  = document.getElementById('pick-toolbar');
var pickCountEl  = document.getElementById('pick-count');
var undoBtn      = document.getElementById('undo-point');
var finishBtn    = document.getElementById('finish-pick');
var cancelBtn    = document.getElementById('cancel-pick');
var pickedListEl = document.getElementById('picked-list');

function addPick(latlng) {
    var p = L.latLng(latlng.lat, latlng.lng);
    pickedPoints.push(p);

    var m = L.circleMarker(p, {
        radius: 6, weight: 2,
        color: '#2563eb', fillColor: '#ffffff', fillOpacity: 1,
        interactive: false
    }).addTo(map);
    pickMarkers.push(m);

    refreshPickPreview();
}

function undoPick() {
    pickedPoints.pop();
    var m = pickMarkers.pop();
    if (m) map.removeLayer(m);
    refreshPickPreview();
}

function clearPicks() {
    pickMarkers.forEach(function (m) { map.removeLayer(m); });
    pickMarkers = [];
    if (pickLine) { map.removeLayer(pickLine); pickLine = null; }
    pickedPoints = [];
    refreshPickPreview();
}

function refreshPickPreview() {
    if (pickLine) { map.removeLayer(pickLine); pickLine = null; }
    if (pickedPoints.length > 1) {
        pickLine = L.polyline(pickedPoints, {
            color: '#2563eb', weight: 4, dashArray: '6 6', interactive: false
        }).addTo(map);
    }

    var n = pickedPoints.length;
    pickCountEl.textContent = n + (n === 1 ? ' point' : ' points');
    undoBtn.disabled   = n === 0;
    finishBtn.disabled = n < 2;

    var stride = parseFloat(document.getElementById('stride').value) || 0.75;
    pickedListEl.innerHTML = '';
    for (var i = 1; i < n; i++) {
        var a = pickedPoints[i - 1];
        var b = pickedPoints[i];
        var brng = bearingBetween(a, b);
        var dist = a.distanceTo(b);
        var steps = Math.max(1, Math.round(dist / stride));

        var row = document.createElement('div');
        row.className = 'picked-row';
        row.innerHTML =
            '<span class="idx">' + i + '</span>' +
            '<span class="brng">' + brng.toFixed(0) + '°</span>' +
            '<span class="steps">' + steps + ' steps</span>' +
            '<span class="dist">' + dist.toFixed(0) + ' m</span>';
        pickedListEl.appendChild(row);
    }
}

function applyPicks() {
    if (pickedPoints.length < 2) return;

    var stride = parseFloat(document.getElementById('stride').value);
    if (!isFinite(stride) || stride <= 0) {
        alert('Please enter a valid step length (m).');
        return;
    }

    var points = pickedPoints.slice();
    var lines = [];
    var totalSteps = 0;

    for (var i = 1; i < points.length; i++) {
        var a = points[i - 1], b = points[i];
        var brng = bearingBetween(a, b);
        var dist = a.distanceTo(b);
        var steps = Math.max(1, Math.round(dist / stride));
        totalSteps += steps;
        lines.push(brng.toFixed(1) + ',' + steps);
    }

    // Fill the forward textarea so the user can edit / re-plot later
    document.getElementById('route-steps').value = lines.join('\n');

    // Draw the picked route as the final route
    if (routeLine) map.removeLayer(routeLine);
    routeLine = L.polyline(points, {
        color: '#dc2626', weight: 5, opacity: 0.9, lineJoin: 'round'
    }).addTo(map);

    document.getElementById('total-distance').textContent =
        calculateTotalDistance(points).toFixed(1);
    document.getElementById('total-steps').textContent = totalSteps;

    setMode('forward');                 // clears picks, hides toolbar
    setSheetOpen(false);
    map.invalidateSize();
    map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });
}

// ============================================================
// Mode switching
// ============================================================
function setMode(mode) {
    var isReverse = mode === 'reverse';
    reverseMode = isReverse;

    document.getElementById('forward-panel').classList.toggle('hidden', isReverse);
    document.getElementById('reverse-panel').classList.toggle('hidden', !isReverse);
    document.getElementById('mode-forward').classList.toggle('active', !isReverse);
    document.getElementById('mode-reverse').classList.toggle('active', isReverse);
    document.getElementById('mode-forward').setAttribute('aria-selected', String(!isReverse));
    document.getElementById('mode-reverse').setAttribute('aria-selected', String(isReverse));

    pickToolbar.classList.toggle('hidden', !isReverse);
    map.getContainer().classList.toggle('picking', isReverse);

    if (isReverse) {
        setSheetOpen(false);
        refreshPickPreview();
    } else {
        clearPicks();
    }
}

// ============================================================
// Wiring
// ============================================================
document.getElementById('gps-button').addEventListener('click', locateUser);
document.getElementById('draw-button').addEventListener('click', plotRouteFromInput);
document.getElementById('clear-button').addEventListener('click', clearRoute);

document.getElementById('mode-forward').addEventListener('click', function () {
    setMode('forward');
});
document.getElementById('mode-reverse').addEventListener('click', function () {
    setMode('reverse');
});

undoBtn.addEventListener('click', undoPick);
finishBtn.addEventListener('click', applyPicks);
cancelBtn.addEventListener('click', function () {
    setMode('forward');
});
document.getElementById('clear-picks').addEventListener('click', clearPicks);

map.on('click', function (e) {
    if (reverseMode) addPick(e.latlng);
});

// Live-update derived list when stride changes
document.getElementById('stride').addEventListener('input', function () {
    if (reverseMode) refreshPickPreview();
});

// Orientation / resize
var resizeTimer;
window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { map.invalidateSize(); }, 150);
});

// Keyboard handling (iOS Safari)
(function () {
    if (!window.visualViewport) return;
    var baseInnerHeight = window.innerHeight;
    window.addEventListener('orientationchange', function () {
        setTimeout(function () { baseInnerHeight = window.innerHeight; }, 300);
    });
    function sync() {
        var layoutShrunk = window.innerHeight < baseInnerHeight - 80;
        var kb = Math.max(0, window.innerHeight - window.visualViewport.height);
        document.documentElement.style.setProperty(
            '--keyboard-inset',
            layoutShrunk ? '0px' : kb + 'px'
        );
    }
    window.visualViewport.addEventListener('resize', sync);
    window.visualViewport.addEventListener('scroll', sync);
})();
