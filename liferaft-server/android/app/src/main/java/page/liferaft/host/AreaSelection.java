package page.liferaft.host;

import java.math.BigDecimal;
import java.util.Objects;

/**
 * One in-memory circular area. Use one instance per draft. All returned values
 * are immutable. Review requests and results are single-instance identity tokens.
 */
public final class AreaSelection {
    /** Beyond the antipode a radius no longer distinguishes a larger spherical cap. */
    public static final double MAX_METRES = Math.PI * 6_371_008.8;

    public enum Unit {
        MILES("1609.344"), KILOMETRES("1000");

        private final BigDecimal scale;
        Unit(String metres) { scale = new BigDecimal(metres); }

        private double convert(double value) {
            if (!Double.isFinite(value) || value <= 0) {
                throw new IllegalArgumentException("Radius must be finite and positive");
            }
            // Check the input before conversion can round an overshoot down to the cap.
            if (value > MAX_METRES / scale.doubleValue()) {
                throw new IllegalArgumentException("Radius exceeds the spherical limit");
            }
            double metres = BigDecimal.valueOf(value).multiply(scale).doubleValue();
            if (!Double.isFinite(metres) || metres > MAX_METRES) {
                throw new IllegalArgumentException("Radius exceeds the spherical limit");
            }
            return metres;
        }
    }

    public enum Coverage { UNKNOWN, NONE, PARTIAL, FULL }

    public static final class Point {
        public final double latitude;
        public final double longitude;

        public Point(double latitude, double longitude) {
            if (!Double.isFinite(latitude) || Math.abs(latitude) > 90 ||
                !Double.isFinite(longitude) || Math.abs(longitude) > 180) {
                throw new IllegalArgumentException("Invalid latitude or longitude");
            }
            this.latitude = latitude;
            this.longitude = longitude;
        }
    }

    public static final class Viewport {
        public final Point focus;
        public final double zoom;

        public Viewport(Point focus, double zoom) {
            this.focus = Objects.requireNonNull(focus);
            if (!Double.isFinite(zoom) || zoom < 0) {
                throw new IllegalArgumentException("Invalid zoom");
            }
            this.zoom = zoom;
        }
    }

    public static final class Area {
        public final Point center;
        public final double radiusMetres;

        private Area(Point center, double radiusMetres) {
            this.center = Objects.requireNonNull(center);
            this.radiusMetres = radiusMetres;
        }
    }

    public static final class Request {
        public final Area area;
        private Request(Area area) { this.area = area; }
    }

    public static final class Review {
        public final Area area;
        public final Coverage coverage;
        /** Null means unavailable. Zero is a known estimate. */
        public final Long estimatedBytes;

        private Review(Area area, Coverage coverage, Long estimatedBytes) {
            this.area = area;
            this.coverage = coverage;
            this.estimatedBytes = estimatedBytes;
        }
    }

    private Area selected;
    private Viewport viewport;
    private Unit unit = Unit.MILES;
    private Request pending;
    private Review current;

    /** No inferred center. The initial viewport starts on the explicitly chosen point. */
    public AreaSelection(Point center) {
        selected = new Area(center, Unit.MILES.convert(10));
        viewport = new Viewport(center, 0);
    }

    public synchronized Area area() { return selected; }
    public synchronized Viewport viewport() { return viewport; }
    public synchronized Unit displayUnit() { return unit; }

    /** For display only. Do not commit rounded display text on unit changes. */
    public synchronized double displayedRadius() {
        return selected.radiusMetres / unit.scale.doubleValue();
    }

    public synchronized void setDisplayUnit(Unit next) {
        unit = Objects.requireNonNull(next);
    }

    public synchronized void moveViewport(Viewport next) {
        viewport = Objects.requireNonNull(next);
    }

    public synchronized void chooseCenter(Point point) {
        Objects.requireNonNull(point);
        if (point.latitude == selected.center.latitude &&
            point.longitude == selected.center.longitude) return;
        selected = new Area(point, selected.radiusMetres);
        invalidateReview();
    }

    /** Call only for a deliberate edit, using the unit shown during that edit. */
    public synchronized void chooseRadius(double value, Unit inputUnit) {
        double metres = Objects.requireNonNull(inputUnit).convert(value);
        if (metres == selected.radiusMetres) return;
        selected = new Area(selected.center, metres);
        invalidateReview();
    }

    /** Also call when a source, estimate policy or freshness window changes. */
    public synchronized void invalidateReview() {
        current = null;
        pending = null;
    }

    public synchronized Request beginReview() {
        current = null;
        pending = new Request(selected);
        return pending;
    }

    /** Returns null for a late, duplicate or foreign callback. No stale result is applied. */
    public synchronized Review finishReview(Request request, Coverage coverage, Long bytes) {
        if (request == null || request != pending) return null;
        pending = null;
        if (bytes != null && bytes < 0) throw new IllegalArgumentException("Negative size");
        current = new Review(selected, Objects.requireNonNull(coverage), bytes);
        return current;
    }

    public synchronized Coverage coverage() {
        return current == null ? Coverage.UNKNOWN : current.coverage;
    }

    public synchronized Long estimatedBytes() {
        return current == null ? null : current.estimatedBytes;
    }

    /** Partial coverage needs an explicit acknowledgement on the displayed review. */
    public synchronized boolean canConfirm(Review displayed, boolean acceptPartial) {
        return displayed != null && displayed == current && displayed.estimatedBytes != null &&
                (displayed.coverage == Coverage.FULL ||
                 (displayed.coverage == Coverage.PARTIAL && acceptPartial));
    }

    /** Consume the reviewed selection once. This neither saves nor installs anything. */
    public synchronized Area confirm(Review displayed, boolean acceptPartial) {
        if (!canConfirm(displayed, acceptPartial)) {
            throw new IllegalStateException("Review the current area and estimate first");
        }
        Area result = displayed.area;
        invalidateReview();
        return result;
    }
}
