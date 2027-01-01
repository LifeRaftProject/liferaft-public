package page.liferaft.host;

import page.liferaft.host.AreaSelection.*;
import static page.liferaft.host.AreaSelection.Coverage.*;
import static page.liferaft.host.AreaSelection.Unit.*;

public final class AreaSelectionTest {
    private static int checks;
    private static void check(boolean value) {
        if (!value) throw new AssertionError("Failed check " + (checks + 1));
        checks++;
    }
    private static void rejects(Class<? extends RuntimeException> expected, Runnable action) {
        try { action.run(); }
        catch (RuntimeException e) {
            if (!expected.isInstance(e)) throw e;
            checks++;
            return;
        }
        throw new AssertionError("Expected " + expected.getSimpleName());
    }
    private static void blocked(AreaSelection s, Review review) {
        check(!s.canConfirm(review, true));
        rejects(IllegalStateException.class, () -> s.confirm(review, true));
    }
    private static Review review(AreaSelection s) {
        return s.finishReview(s.beginReview(), FULL, 1024L);
    }
    private static AreaSelection draft() { return new AreaSelection(new Point(0, 0)); }
    private static void unitsAndView() {
        AreaSelection s = draft();
        check(s.displayUnit() == MILES && s.displayedRadius() == 10);
        Area a = s.area();
        check(a.radiusMetres == 16093.44);
        Request r = s.beginReview();
        for (int i = 0; i < 100; i++) {
            s.setDisplayUnit(KILOMETRES);
            check(Math.abs(s.displayedRadius() - 16.09344) < 1e-12);
            s.moveViewport(new Viewport(new Point(1, -1), i % 20));
            s.setDisplayUnit(MILES);
        }
        check(s.area() == a && s.viewport().focus != a.center);
        check(s.displayedRadius() == 10 && a.radiusMetres == 16093.44);
        Review done = s.finishReview(r, FULL, 0L);
        s.chooseRadius(16.09344, KILOMETRES);
        s.chooseCenter(new Point(-0.0, 0));
        s.moveViewport(new Viewport(new Point(2, 2), 0));
        s.setDisplayUnit(KILOMETRES);
        check(s.canConfirm(done, false) && s.area() == a);
        check(s.confirm(done, false) == a);
        blocked(s, done);
    }
    private static void stale() {
        AreaSelection s = draft();
        blocked(s, null);
        check(s.coverage() == UNKNOWN && s.estimatedBytes() == null);
        Review first = review(s);
        Viewport v = s.viewport();
        s.chooseCenter(new Point(1, 1));
        check(s.viewport() == v && s.coverage() == UNKNOWN && s.estimatedBytes() == null);
        blocked(s, first);
        Request middle = s.beginReview();
        s.chooseCenter(new Point(0, 0));
        check(s.finishReview(middle, FULL, 1L) == null);
        blocked(s, first);
        Review second = review(s);
        s.chooseRadius(1, KILOMETRES);
        check(s.area().radiusMetres == 1000);
        blocked(s, second);
        Request late = s.beginReview();
        s.chooseRadius(10, MILES);
        check(s.finishReview(late, FULL, 1L) == null);
        blocked(s, second);
        Request one = s.beginReview(), two = s.beginReview();
        check(s.finishReview(one, FULL, 0L) == null);
        Review fresh = s.finishReview(two, FULL, 22L);
        check(s.finishReview(two, NONE, 1L) == null && s.canConfirm(fresh, false));
        check(s.estimatedBytes() == 22L);
        blocked(s, first);
        s.beginReview();
        blocked(s, fresh);
        Request expired = s.beginReview();
        s.invalidateReview();
        check(s.finishReview(expired, FULL, 22L) == null);
    }
    private static void decisions() {
        AreaSelection s = draft(), other = draft();
        Request req = s.beginReview();
        check(other.finishReview(req, FULL, 4L) == null);
        Review partial = s.finishReview(req, PARTIAL, 4L);
        check(!s.canConfirm(partial, false));
        rejects(IllegalStateException.class, () -> s.confirm(partial, false));
        check(s.canConfirm(partial, true));
        Review own = review(other);
        blocked(other, partial);
        check(other.canConfirm(own, false));
        check(s.confirm(partial, true) == partial.area);
        for (Coverage c : Coverage.values()) {
            Review noSize = s.finishReview(s.beginReview(), c, null);
            blocked(s, noSize);
            check(s.estimatedBytes() == null && s.coverage() == c);
        }
        for (Coverage c : new Coverage[]{NONE, UNKNOWN}) {
            blocked(s, s.finishReview(s.beginReview(), c, 100L));
        }
        check(other.canConfirm(own, false));
    }
    private static void boundaries() {
        AreaSelection s = draft();
        s.chooseCenter(new Point(-90, -180));
        s.chooseCenter(new Point(90, 180));
        check(s.area().center.latitude == 90 && s.area().center.longitude == 180);
        s.chooseRadius(AreaSelection.MAX_METRES / 1000, KILOMETRES);
        check(Math.abs(s.area().radiusMetres - AreaSelection.MAX_METRES) < 1e-8);
        s.chooseRadius(0.001, KILOMETRES);
        check(s.area().radiusMetres == 1);
        Area a = s.area();
        for (double x : new double[]{Double.NaN,Double.NEGATIVE_INFINITY,Double.POSITIVE_INFINITY}) {
            rejects(IllegalArgumentException.class, () -> new Point(x, 0));
            rejects(IllegalArgumentException.class, () -> new Point(0, x));
            rejects(IllegalArgumentException.class, () -> new Viewport(a.center, x));
            rejects(IllegalArgumentException.class, () -> s.chooseRadius(x, MILES));
        }
        for (double sign : new double[]{-1,1}) {
            rejects(IllegalArgumentException.class, () -> new Point(sign * 90.001, 0));
            rejects(IllegalArgumentException.class, () -> new Point(0, sign * 180.001));
        }
        for (double x : new double[]{0,-1,21000,Double.MAX_VALUE}) {
            rejects(IllegalArgumentException.class, () -> s.chooseRadius(x, KILOMETRES));
        }
        rejects(IllegalArgumentException.class, () -> new Viewport(a.center, -1));
        check(a == s.area());
        Request r = s.beginReview();
        rejects(IllegalArgumentException.class, () -> s.finishReview(r, FULL, -1L));
        check(s.finishReview(r, FULL, 5L) == null);
        blocked(s, null);
    }
    public static void main(String[] args) {
        unitsAndView(); stale(); decisions(); boundaries();
        System.out.println("PASS " + checks + " checks: units, viewport, stale reviews, decisions, boundaries");
    }
}
