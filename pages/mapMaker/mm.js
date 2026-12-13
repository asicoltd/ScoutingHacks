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

// ============================================================
// Route
// ============================================================
function plotRouteFromInput() {
    var stride = parseFloat(document.getElementById('stride').value);
    if (!isFinite(stride) || stride <= 0) {
        alert('Please enter a valid step length (m).');
        return;
    }

    var raw = document.getElementById('route-steps').value;
    var lines = raw.split(/\r?\n/)
                   .map(function (l) { return l.trim(); })
                   .filter(Boolean);

    if (lines.length === 0) {
        alert('Please enter at least one "degree,steps" line.');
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

        // ── THE FIX ───────────────────────────────────────
        // Absolute heading (each angle is a compass bearing):
        bearing = angle;
        // If you ever want relative turns instead, use:
        //   bearing = (bearing + angle) % 360;
        // ──────────────────────────────────────────────────

        current = moveByBearing(current, bearing, steps * stride);
        latlngs.push(current);
    });

    if (skipped.length) {
        console.warn('Skipped invalid line(s):', skipped.join(', '));
    }

    if (latlngs.length < 2) {
        alert('No valid "degree,steps" lines found.');
        return;
    }

    if (routeLine) map.removeLayer(routeLine);
    routeLine = L.polyline(latlngs, {
        color: '#dc2626', weight: 5, opacity: 0.9, lineJoin: 'round'
    }).addTo(map);

    // Safe on mobile when the keyboard just hid
    map.invalidateSize();
    setSheetOpen(false);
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
// Wiring
// ============================================================
document.getElementById('gps-button').addEventListener('click', locateUser);
document.getElementById('draw-button').addEventListener('click', plotRouteFromInput);
document.getElementById('clear-button').addEventListener('click', clearRoute);

// Orientation / resize
var resizeTimer;
window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { map.invalidateSize(); }, 150);
});

// Keyboard handling: adjust sheet bottom inset when the virtual keyboard
// appears on browsers that do NOT shrink the layout viewport (iOS Safari).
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
