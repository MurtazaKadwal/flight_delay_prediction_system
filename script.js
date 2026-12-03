
/* Flight Intelligence frontend
   API contract is based on the supplied FastAPI FlightInput and /predict response.
*/
"use strict";

// ==========================================
// 1. API CONFIGURATION
// ==========================================

// Change this URL when deploying your backend.
const API_BASE_URL = "https://flight-delay-prediction-system-1ah8.onrender.com";

const PREDICT_ENDPOINT = `${API_BASE_URL}/predict`;
const HEALTH_ENDPOINT = `${API_BASE_URL}/health`;

// ==========================================
// 2. DOM ELEMENTS
// ==========================================

const form = document.getElementById("flightForm");
const predictButton = document.getElementById("predictButton");
const formError = document.getElementById("formError");
const resultEmpty = document.getElementById("resultEmpty");
const resultContent = document.getElementById("resultContent");
const historyList = document.getElementById("historyList");

// ==========================================
// 3. APPLICATION STATE
// ==========================================

let predictionHistory = [];
let distributionChart = null;
let lastSuccessfulResult = null;

// Numerical fields supported by the backend.
const numericFields = {
    distance_km: { min: 0 },
    temperature_c: {},
    precipitation_mm: { min: 0 },
    wind_speed_kmh: { min: 0 },
    visibility_km: { min: 0 },
    airport_congestion_score: {}
};

// ==========================================
// 4. HELPER FUNCTIONS
// ==========================================

// Get input values from HTML.
function getValue(id) {
    return document.getElementById(id).value.trim();
}

// Update backend connection indicator.
function setApiStatus(state, message) {
    const status = document.getElementById("apiStatus");

    status.classList.remove("online", "offline");

    if (state === "online") {
        status.classList.add("online");
    }

    if (state === "offline") {
        status.classList.add("offline");
    }

    document.getElementById("apiStatusText").textContent = message;
}

// ==========================================
// 5. CHECK BACKEND CONNECTION
// ==========================================

async function checkApiHealth() {

    try {

        const response = await fetch(HEALTH_ENDPOINT, {
            method: "GET"
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        if (
            data.status === "healthy" &&
            data.model_loaded === true
        ) {

            setApiStatus(
                "online",
                "Backend connected · Model loaded"
            );

        } else {

            setApiStatus(
                "offline",
                "Backend reachable · Model status uncertain"
            );

        }

    } catch (error) {

        setApiStatus(
            "offline",
            "Backend not reachable"
        );

    }
}

// ==========================================
// 6. FORM VALIDATION
// ==========================================

function clearFieldErrors() {

    document.querySelectorAll(".field.invalid").forEach(el => {
        el.classList.remove("invalid");
    });

    document.querySelectorAll(".field-error").forEach(el => {
        el.textContent = "";
    });

    formError.hidden = true;
    formError.textContent = "";
}


function showFieldError(fieldName, message) {

    const input = document.getElementById(fieldName);

    const field = input?.closest(".field");

    const error = document.querySelector(
        `[data-error-for="${fieldName}"]`
    );

    if (field) {
        field.classList.add("invalid");
    }

    if (error) {
        error.textContent = message;
    }

}


function validateForm() {

    clearFieldErrors();

    let valid = true;

    // Mandatory fields.
    [
        "flight_date",
        "origin_airport",
        "destination_airport"
    ].forEach(name => {

        if (!getValue(name)) {

            showFieldError(
                name,
                "This field is required."
            );

            valid = false;

        }

    });

    // Origin and destination cannot be identical.
    const origin = getValue("origin_airport");
    const destination = getValue("destination_airport");

    if (
        origin &&
        destination &&
        origin.toUpperCase() === destination.toUpperCase()
    ) {

        showFieldError(
            "destination_airport",
            "Origin and destination must be different."
        );

        valid = false;

    }

    // Validate numerical inputs.
    Object.entries(numericFields).forEach(([name, rules]) => {

        const raw = getValue(name);

        if (!raw) return;

        const value = Number(raw);

        if (!Number.isFinite(value)) {

            showFieldError(
                name,
                "Enter a valid number."
            );

            valid = false;

        } else if (
            rules.min !== undefined &&
            value < rules.min
        ) {

            showFieldError(
                name,
                `Value must be at least ${rules.min}.`
            );

            valid = false;

        }

    });

    if (!valid) {

        formError.textContent =
            "Please review the highlighted fields before submitting.";

        formError.hidden = false;

    }

    return valid;
}

// ==========================================
// 7. BUILD API REQUEST
// ==========================================

function buildApiPayload() {

    const payload = {

        flight_date: getValue("flight_date"),

        origin_airport: getValue("origin_airport").toUpperCase(),

        destination_airport: getValue("destination_airport").toUpperCase()

    };

    // Optional categorical fields.
    const textFields = [
        "airline",
        "weather_condition",
        "traffic_level"
    ];

    textFields.forEach(name => {

        const value = getValue(name);

        if (value !== "") {
            payload[name] = value;
        }

    });

    // Optional departure time.
    const time = getValue("scheduled_departure_time");

    if (time) {
        payload.scheduled_departure_time = time;
    }

    // Optional numerical fields.
    Object.keys(numericFields).forEach(name => {

        const raw = getValue(name);

        if (raw !== "") {
            payload[name] = Number(raw);
        }

    });

    /*
       Do not send derived fields such as:
       day_of_week
       day_of_month
       month
       departure_hour
       route
       is_weekend
       departure_period
       season

       Your backend handles these calculations.
    */

    return payload;
}

// ==========================================
// 8. LOADING STATE
// ==========================================

function setLoading(isLoading) {

    predictButton.disabled = isLoading;

    predictButton.classList.toggle(
        "loading",
        isLoading
    );

    predictButton.querySelector(".button-label").textContent =
        isLoading
            ? "Assessing flight..."
            : "Predict delay risk";

}

// ==========================================
// 9. API ERROR HANDLING
// ==========================================

async function readApiError(response) {

    let body;

    try {

        body = await response.json();

    } catch (_) {

        return `Request failed (HTTP ${response.status}).`;

    }

    // Pydantic validation errors.
    if (Array.isArray(body.detail)) {

        return body.detail.map(item => {

            const location = Array.isArray(item.loc)
                ? item.loc.slice(1).join(" → ")
                : "Input";

            return `${location}: ${item.msg || "Invalid value"}`;

        }).join(" | ");

    }

    if (typeof body.detail === "string") {
        return body.detail;
    }

    return body.message ||
        `Request failed (HTTP ${response.status}).`;

}

// ==========================================
// 10. VALIDATE API RESPONSE
// ==========================================

function validatePredictionResponse(data) {

    const required = [
        "success",
        "prediction",
        "prediction_label",
        "delay_probability_percentage",
        "flight_details"
    ];

    const missing = required.filter(
        key => !(key in data)
    );

    if (missing.length) {

        throw new Error(
            `The API response is missing: ${missing.join(", ")}.`
        );

    }

    const probability = Number(
        data.delay_probability_percentage
    );

    if (
        !Number.isFinite(probability) ||
        probability < 0 ||
        probability > 100
    ) {

        throw new Error(
            "The API returned an invalid delay probability percentage."
        );

    }

    if (![0, 1].includes(Number(data.prediction))) {

        throw new Error(
            "The API returned an unknown prediction class."
        );

    }

    if (data.success !== true) {

        throw new Error(
            "The API did not confirm a successful prediction."
        );

    }

    return probability;
}

// ==========================================
// 11. SEND PREDICTION REQUEST
// ==========================================

async function submitPrediction(event) {

    event.preventDefault();

    if (!validateForm()) return;

    setLoading(true);

    clearFieldErrors();

    try {

        const payload = buildApiPayload();

        // Send request to FastAPI.
        const response = await fetch(PREDICT_ENDPOINT, {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify(payload)

        });

        // Handle HTTP errors.
        if (!response.ok) {

            const message = await readApiError(response);

            throw new Error(message);

        }

        // Read actual backend response.
        const data = await response.json();

        validatePredictionResponse(data);

        // Display actual prediction.
        renderPrediction(data);

        // Store successful prediction.
        addPredictionToHistory(data);

        setApiStatus(
            "online",
            "Backend connected · Model loaded"
        );

        document.getElementById("resultCard")
            .scrollIntoView({
                behavior: "smooth",
                block: "nearest"
            });

    } catch (error) {

        const message = error instanceof TypeError

            ? "Could not connect to the backend. Check that FastAPI is running and that the frontend origin is allowed by CORS."

            : error.message ||
              "Something went wrong while requesting the prediction.";

        formError.textContent = message;

        formError.hidden = false;

        if (
            message.toLowerCase().includes("connect") ||
            error instanceof TypeError
        ) {

            setApiStatus(
                "offline",
                "Backend not reachable"
            );

        }

    } finally {

        setLoading(false);

    }

}

// ==========================================
// 12. ANIMATED PROBABILITY GAUGE
// ==========================================

function animateGauge(targetPercent, delayed) {

    const gauge = document.getElementById("probabilityGauge");

    const valueNode = document.getElementById("probabilityValue");

    const color = delayed
        ? "#DC2626"
        : "#16A34A";

    gauge.style.setProperty(
        "--gauge-color",
        color
    );

    const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
    ).matches;

    const duration = reducedMotion ? 0 : 1000;

    const start = performance.now();

    function frame(now) {

        const progress = duration === 0
            ? 1
            : Math.min((now - start) / duration, 1);

        const eased = 1 - Math.pow(1 - progress, 3);

        const current = targetPercent * eased;

        gauge.style.setProperty(
            "--gauge-angle",
            `${current * 3.6}deg`
        );

        valueNode.textContent =
            `${current.toFixed(2)}%`;

        if (progress < 1) {
            requestAnimationFrame(frame);
        }

    }

    requestAnimationFrame(frame);

}

// ==========================================
// 13. DATE AND TIME FORMATTING
// ==========================================

function formatDate(dateString) {

    if (!dateString) return "—";

    const date = new Date(
        `${dateString}T00:00:00`
    );

    return Number.isNaN(date.getTime())
        ? dateString
        : new Intl.DateTimeFormat(undefined, {
            day: "2-digit",
            month: "short",
            year: "numeric"
        }).format(date);

}


function formatDeparture(details) {

    const hour = details.departure_hour;

    if (
        hour === null ||
        hour === undefined ||
        !Number.isFinite(Number(hour))
    ) {
        return "Not provided";
    }

    const totalMinutes = Math.round(
        Number(hour) * 60
    );

    const hh = String(
        Math.floor(totalMinutes / 60) % 24
    ).padStart(2, "0");

    const mm = String(
        totalMinutes % 60
    ).padStart(2, "0");

    return `${hh}:${mm}`;

}

// ==========================================
// 14. DISPLAY PREDICTION RESULT
// ==========================================

function renderPrediction(data) {

    const delayed = Number(data.prediction) === 1;

    const details = data.flight_details || {};

    const probability = Number(
        data.delay_probability_percentage
    );

    lastSuccessfulResult = data;

    resultEmpty.hidden = true;

    resultContent.hidden = false;

    // Prediction status badge.
    const badge = document.getElementById("resultBadge");

    badge.className = `result-badge ${
        delayed
            ? "result-badge-delayed"
            : "result-badge-clear"
    }`;

    badge.textContent = delayed
        ? "DELAY RISK FLAGGED"
        : "LOWER DELAY RISK";

    // Main prediction status.
    const status = document.getElementById(
        "predictionStatus"
    );

    status.classList.toggle(
        "is-delayed",
        delayed
    );

    document.getElementById(
        "predictionStatusIcon"
    ).innerHTML = delayed

        ? '<i class="fa-solid fa-triangle-exclamation"></i>'

        : '<i class="fa-solid fa-circle-check"></i>';

    document.getElementById(
        "predictionLabel"
    ).textContent = data.prediction_label;

    document.getElementById(
        "predictionSubtext"
    ).textContent = delayed

        ? "The model classified this flight as delayed."

        : "The model classified this flight as not delayed.";

    // Probability gauge.
    animateGauge(probability, delayed);

    // Prediction interpretation.
    document.getElementById(
        "interpretationText"
    ).textContent = delayed

        ? "The model estimates an elevated probability of delay for the submitted flight information."

        : "The model estimates a lower probability of delay for the submitted flight information.";

    // Flight details.
    document.getElementById(
        "summaryOrigin"
    ).textContent = details.origin_airport || "—";

    document.getElementById(
        "summaryDestination"
    ).textContent = details.destination_airport || "—";

    document.getElementById(
        "summaryAirline"
    ).textContent = details.airline || "Not provided";

    document.getElementById(
        "summaryDate"
    ).textContent = formatDate(details.flight_date);

    document.getElementById(
        "summaryDeparture"
    ).textContent = formatDeparture(details);

}

// ==========================================
// 15. PREDICTION HISTORY
// ==========================================

function addPredictionToHistory(data) {

    const details = data.flight_details || {};

    const item = {

        prediction: Number(data.prediction),

        label: data.prediction_label,

        probability: Number(
            data.delay_probability_percentage
        ),

        origin: details.origin_airport || "—",

        destination: details.destination_airport || "—",

        date: details.flight_date || "",

        airline: details.airline || "Airline not specified",

        createdAt: new Date()

    };

    predictionHistory.unshift(item);

    predictionHistory = predictionHistory.slice(0, 30);

    renderHistory();

    renderSessionStats();

}


function renderHistory() {

    if (!predictionHistory.length) {

        historyList.innerHTML = `
            <div class="history-empty">
                <i class="fa-regular fa-clock"></i>
                <span>No predictions yet</span>
                <small>Your completed predictions will appear here.</small>
            </div>
        `;

        return;

    }

    historyList.innerHTML = predictionHistory
        .slice(0, 6)
        .map(item => {

            const delayed = item.prediction === 1;

            return `
                <div class="history-item">

                    <div>

                        <div class="history-route">
                            ${escapeHtml(item.origin)}
                            <i class="fa-solid fa-arrow-right"></i>
                            ${escapeHtml(item.destination)}
                        </div>

                        <div class="history-meta">
                            ${escapeHtml(formatDate(item.date))}
                            ·
                            ${escapeHtml(item.airline)}
                        </div>

                    </div>

                    <div>

                        <div class="history-result ${
                            delayed ? "delayed" : "clear"
                        }">

                            ${delayed ? "DELAYED" : "NOT DELAYED"}

                        </div>

                        <div class="history-prob">
                            ${item.probability.toFixed(2)}% probability
                        </div>

                    </div>

                </div>
            `;

        }).join("");

}

// ==========================================
// 16. SESSION ANALYTICS
// ==========================================

function renderSessionStats() {

    const delayed = predictionHistory.filter(
        item => item.prediction === 1
    ).length;

    const clear = predictionHistory.length - delayed;

    document.getElementById(
        "sessionTotal"
    ).textContent = predictionHistory.length;

    document.getElementById(
        "sessionDelayed"
    ).textContent = delayed;

    document.getElementById(
        "sessionNotDelayed"
    ).textContent = clear;

    const empty = document.getElementById("chartEmpty");

    empty.hidden = predictionHistory.length > 0;

    renderDistributionChart(delayed, clear);

}

// ==========================================
// 17. CHART.JS DISTRIBUTION CHART
// ==========================================

function renderDistributionChart(delayed, clear) {

    const canvas = document.getElementById(
        "distributionChart"
    );

    if (!window.Chart || !canvas) return;

    if (distributionChart) {
        distributionChart.destroy();
    }

    distributionChart = new Chart(canvas, {

        type: "doughnut",

        data: {

            labels: [
                "Predicted delayed",
                "Predicted not delayed"
            ],

            datasets: [{

                data: [delayed, clear],

                backgroundColor: [
                    "#DC6262",
                    "#2EAA72"
                ],

                borderColor: "#FFFFFF",

                borderWidth: 4,

                hoverOffset: 5

            }]

        },

        options: {

            responsive: true,

            maintainAspectRatio: false,

            cutout: "70%",

            plugins: {

                legend: {

                    position: "bottom",

                    labels: {

                        usePointStyle: true,

                        pointStyle: "circle",

                        boxWidth: 7,

                        padding: 17,

                        color: "#718397",

                        font: {
                            family: "DM Sans",
                            size: 10
                        }

                    }

                },

                tooltip: {

                    callbacks: {

                        label: context =>
                            ` ${context.label}: ${context.raw}`

                    }

                }

            }

        }

    });

}

// ==========================================
// 18. HTML SECURITY HELPER
// ==========================================

// Prevent user-provided values from being interpreted as HTML.
function escapeHtml(value) {

    return String(value).replace(
        /[&<>"']/g,
        char => ({

            "&": "&amp;",

            "<": "&lt;",

            ">": "&gt;",

            '"': "&quot;",

            "'": "&#039;"

        })[char]
    );

}

// ==========================================
// 19. COPY PREDICTION RESULTS
// ==========================================

async function copyResults() {

    if (!lastSuccessfulResult) return;

    const d = lastSuccessfulResult.flight_details || {};

    const text = [

        "FLIGHT INTELLIGENCE — PREDICTION RESULT",

        `Prediction: ${lastSuccessfulResult.prediction_label}`,

        `Delay probability: ${Number(
            lastSuccessfulResult.delay_probability_percentage
        ).toFixed(2)}%`,

        `Route: ${d.origin_airport || "—"} → ${
            d.destination_airport || "—"
        }`,

        `Airline: ${d.airline || "Not provided"}`,

        `Flight date: ${d.flight_date || "—"}`,

        `Departure hour: ${formatDeparture(d)}`,

        "Note: This is a model estimate, not a guaranteed flight outcome."

    ].join("\n");

    const button = document.getElementById("copyResult");

    try {

        await navigator.clipboard.writeText(text);

        button.innerHTML =
            '<i class="fa-solid fa-check"></i> Copied';

        setTimeout(() => {

            button.innerHTML =
                '<i class="fa-regular fa-copy"></i> Copy results';

        }, 1800);

    } catch (_) {

        const temporary = document.createElement("textarea");

        temporary.value = text;

        document.body.appendChild(temporary);

        temporary.select();

        document.execCommand("copy");

        temporary.remove();

        button.innerHTML =
            '<i class="fa-solid fa-check"></i> Copied';

        setTimeout(() => {

            button.innerHTML =
                '<i class="fa-regular fa-copy"></i> Copy results';

        }, 1800);

    }

}

// ==========================================
// 20. RESET PREDICTION RESULT
// ==========================================

function resetResult() {

    lastSuccessfulResult = null;

    resultContent.hidden = true;

    resultEmpty.hidden = false;

    document.getElementById(
        "resultBadge"
    ).className = "result-badge result-badge-idle";

    document.getElementById(
        "resultBadge"
    ).textContent = "AWAITING INPUT";

}

// ==========================================
// 21. EVENT LISTENERS
// ==========================================

// Prediction form submission.
form.addEventListener(
    "submit",
    submitPrediction
);

// Clear form.
form.addEventListener("reset", () => {

    setTimeout(() => {

        clearFieldErrors();

        resetResult();

    }, 0);

});

// Predict another flight.
document.getElementById(
    "anotherFlight"
).addEventListener("click", () => {

    form.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });

    document.getElementById(
        "flight_date"
    ).focus({
        preventScroll: true
    });

});

// Copy result.
document.getElementById(
    "copyResult"
).addEventListener(
    "click",
    copyResults
);

// Clear prediction history.
document.getElementById(
    "clearHistory"
).addEventListener("click", () => {

    predictionHistory = [];

    renderHistory();

    renderSessionStats();

});

// Mobile navigation.
document.getElementById(
    "mobileMenuToggle"
).addEventListener("click", () => {

    const nav = document.getElementById("mainNav");

    const open = nav.classList.toggle("open");

    document.getElementById(
        "mobileMenuToggle"
    ).setAttribute(
        "aria-expanded",
        String(open)
    );

    document.getElementById(
        "mobileMenuToggle"
    ).innerHTML = open

        ? '<i class="fa-solid fa-xmark"></i>'

        : '<i class="fa-solid fa-bars"></i>';

});

// Close mobile navigation after clicking a link.
document.querySelectorAll(
    ".nav-link, .nav-cta, .main-nav a"
).forEach(link => {

    link.addEventListener("click", () => {

        document.getElementById(
            "mainNav"
        ).classList.remove("open");

        document.getElementById(
            "mobileMenuToggle"
        ).setAttribute(
            "aria-expanded",
            "false"
        );

        document.getElementById(
            "mobileMenuToggle"
        ).innerHTML =
            '<i class="fa-solid fa-bars"></i>';

    });

});

// ==========================================
// 22. ACTIVE NAVIGATION HIGHLIGHT
// ==========================================

const navLinks = [
    ...document.querySelectorAll(".nav-link")
];

const sections = navLinks
    .map(link =>
        document.querySelector(
            link.getAttribute("href")
        )
    )
    .filter(Boolean);

if ("IntersectionObserver" in window) {

    const observer = new IntersectionObserver(
        entries => {

            entries.forEach(entry => {

                if (entry.isIntersecting) {

                    navLinks.forEach(link => {

                        link.classList.toggle(
                            "active",
                            link.getAttribute("href") ===
                            `#${entry.target.id}`
                        );

                    });

                }

            });

        },
        {
            rootMargin: "-25% 0px -65% 0px"
        }
    );

    sections.forEach(section => {
        observer.observe(section);
    });

}

// ==========================================
// 23. INITIALIZE APPLICATION
// ==========================================

// Initialize analytics.
renderSessionStats();

// Check FastAPI connection.
checkApiHealth();
