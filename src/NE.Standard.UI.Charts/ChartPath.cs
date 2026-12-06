using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace NE.Standard.UI.Charts;

/// <summary>One straight piece of a drawn line, from one place to the next.</summary>
/// <param name="X1">Where it starts, across.</param>
/// <param name="Y1">Where it starts, down.</param>
/// <param name="X2">Where it ends, across.</param>
/// <param name="Y2">Where it ends, down.</param>
public readonly record struct ChartSegment(double X1, double Y1, double X2, double Y2);

/// <summary>
/// A series as the SVG it becomes; <c>chart-path.ts</c> is its twin, so a server- and a browser-drawn chart match exactly.
/// </summary>
public static class ChartPath
{
    /// <summary>About how long a piece of a curve is, in drawing units: short enough that the pieces read as the curve.</summary>
    private const double CurvePiece = 4;

    /// <summary>
    /// The line through the points, broken wherever a row had no value; a lone point is shown by its marker.
    /// </summary>
    public static string Line(IReadOnlyList<ChartPoint> points, ChartScale x, ChartScale y, ChartPlot plot, bool stepped, bool smooth)
    {
        ArgumentNullException.ThrowIfNull(points);

        StringBuilder builder = new();
        List<(double X, double Y)> run = [];

        for (var i = 0; i < points.Count;)
        {
            i = ReadRun(points, i, x, y, plot, run);
            AppendRun(builder, run, stepped, smooth);
        }

        return builder.ToString();
    }

    /// <summary>
    /// The places of the unbroken run that starts at <paramref name="start"/>, into <paramref name="run"/>; returns the index past the
    /// row with no value that ends it.
    /// </summary>
    private static int ReadRun(IReadOnlyList<ChartPoint> points, int start, ChartScale x, ChartScale y, ChartPlot plot, List<(double X, double Y)> run)
    {
        run.Clear();

        for (var i = start; i < points.Count; i++)
        {
            ChartPoint point = points[i];

            if (point.Y is not double value)
                return i + 1;

            run.Add((plot.X(x, point.X), plot.Y(y, value)));
        }

        return points.Count;
    }

    /// <summary>
    /// The band between a series' line and its <see cref="ChartPoint.Base"/> or the axis's zero.
    /// </summary>
    public static string Area(IReadOnlyList<ChartPoint> points, ChartScale x, ChartScale y, ChartPlot plot, bool stepped, bool smooth)
    {
        ArgumentNullException.ThrowIfNull(points);

        var zero = plot.Y(y, y.Within(0));
        StringBuilder builder = new();
        var start = -1;

        for (var i = 0; i <= points.Count; i++)
        {
            if (i < points.Count && points[i].Y is not null)
            {
                if (start < 0)
                    start = i;

                continue;
            }

            if (start >= 0)
                AppendBand(builder, points, start, i - 1, x, y, plot, stepped, smooth, zero);

            start = -1;
        }

        return builder.ToString();
    }

    /// <summary>
    /// The line <see cref="Line"/> describes as straight pieces, since a lone line antialiases smoothly where a path steps.
    /// </summary>
    public static IReadOnlyList<ChartSegment> Segments(IReadOnlyList<ChartPoint> points, ChartScale x, ChartScale y, ChartPlot plot, bool stepped, bool smooth)
    {
        ArgumentNullException.ThrowIfNull(points);

        List<ChartSegment> segments = [];
        List<(double X, double Y)> run = [];

        for (var i = 0; i < points.Count;)
        {
            i = ReadRun(points, i, x, y, plot, run);
            AddRunPieces(segments, run, stepped, smooth, plot);
        }

        return segments;
    }

    /// <summary>
    /// One unbroken run's pieces, the way <see cref="Line"/> walks it: straight, stepped, or curved. A piece wholly beside the plot is
    /// left out, or a window deep in many points would lay a piece of every one of them off the plot.
    /// </summary>
    private static void AddRunPieces(List<ChartSegment> segments, List<(double X, double Y)> run, bool stepped, bool smooth, ChartPlot plot)
    {
        if (run.Count < 2)
            return;

        if (stepped)
        {
            AddStepPieces(segments, run, plot);
            return;
        }

        for (var i = 1; i < run.Count; i++)
        {
            if (smooth)
                AddCurvePieces(segments, run, i, plot);
            else
                AddShownSegment(segments, plot, run[i - 1].X, run[i - 1].Y, run[i].X, run[i].Y);
        }
    }

    /// <summary>The stair <see cref="AppendSteps"/> draws: each value holds across to the next point's x, then steps up or down onto it.</summary>
    private static void AddStepPieces(List<ChartSegment> segments, List<(double X, double Y)> run, ChartPlot plot)
    {
        for (var i = 1; i < run.Count; i++)
        {
            (var fromX, var fromY) = run[i - 1];
            (var toX, var toY) = run[i];

            AddShownSegment(segments, plot, fromX, fromY, toX, fromY);
            AddShownSegment(segments, plot, toX, fromY, toX, toY);
        }
    }

    /// <summary>A piece from one place to another, left out where it lies wholly beside the plot.</summary>
    private static void AddShownSegment(List<ChartSegment> segments, ChartPlot plot, double fromX, double fromY, double toX, double toY)
    {
        if (!Beside(plot, Math.Min(fromX, toX), Math.Max(fromX, toX)))
            AddSegment(segments, fromX, fromY, toX, toY);
    }

    /// <summary>Whether a stretch across, from its least x to its greatest, lies wholly before or past the plot, where none of it shows.</summary>
    private static bool Beside(ChartPlot plot, double least, double greatest)
        => greatest < plot.Left || least > plot.Right;

    /// <summary>
    /// The curve <see cref="AppendCurve"/> draws into a point, cut into pieces about <see cref="CurvePiece"/> long — none where it lies
    /// wholly beside the plot, and no more than the plot's edge is long, which a curve through a value far off a zoomed plot would
    /// pass many times over.
    /// </summary>
    private static void AddCurvePieces(List<ChartSegment> segments, List<(double X, double Y)> run, int index, ChartPlot plot)
    {
        var before = Math.Max(0, index - 2);
        var after = Math.Min(run.Count - 1, index + 1);

        (var startX, var startY) = run[index - 1];
        (var endX, var endY) = run[index];
        var firstX = startX + ((endX - run[before].X) / 6);
        var firstY = startY + ((endY - run[before].Y) / 6);
        var secondX = endX - ((run[after].X - startX) / 6);
        var secondY = endY - ((run[after].Y - startY) / 6);

        // The curve lies inside the four points it is drawn through and toward, so one whose four lie beside the plot shows nothing.
        if (Beside(plot, Math.Min(Math.Min(startX, firstX), Math.Min(secondX, endX)), Math.Max(Math.Max(startX, firstX), Math.Max(secondX, endX))))
            return;

        var reach = Distance(startX, startY, firstX, firstY) + Distance(firstX, firstY, secondX, secondY) + Distance(secondX, secondY, endX, endY);
        // Capped while a double: an infinite reach cast to an int first is no count at all.
        var pieces = (int)Math.Max(1, Math.Min(Math.Ceiling(reach / CurvePiece), Math.Ceiling(2 * (plot.Width + plot.Height) / CurvePiece)));
        var atX = startX;
        var atY = startY;

        for (var k = 1; k <= pieces; k++)
        {
            var t = (double)k / pieces;
            var rest = 1 - t;
            var a = rest * rest * rest;
            var b = 3 * rest * rest * t;
            var c = 3 * rest * t * t;
            var d = t * t * t;
            var nextX = (a * startX) + (b * firstX) + (c * secondX) + (d * endX);
            var nextY = (a * startY) + (b * firstY) + (c * secondY) + (d * endY);

            AddSegment(segments, atX, atY, nextX, nextY);
            atX = nextX;
            atY = nextY;
        }
    }

    private static double Distance(double fromX, double fromY, double toX, double toY)
        => Math.Sqrt(((toX - fromX) * (toX - fromX)) + ((toY - fromY) * (toY - fromY)));

    /// <summary>A piece from one place to another; none where the two are the same place, which would draw a dot of the line's cap.</summary>
    internal static void AddSegment(List<ChartSegment> segments, double fromX, double fromY, double toX, double toY)
    {
        if (fromX != toX || fromY != toY)
            segments.Add(new ChartSegment(fromX, fromY, toX, toY));
    }

    /// <summary>A coordinate as the markup carries it: two decimals at most, invariant, and never a negative zero.</summary>
    public static string Coord(double value)
    {
        if (!double.IsFinite(value))
            return "0";

        // Half away from zero's way up, not .NET's to-even: the browser's Math.round is what the other port has.
        var rounded = Math.Floor((value * 100) + 0.5) / 100;

        return (rounded == 0 ? 0 : rounded).ToString(CultureInfo.InvariantCulture);
    }

    private static void AppendCoord(StringBuilder builder, double value)
    {
        if (!double.IsFinite(value))
        {
            _ = builder.Append('0');
            return;
        }

        var rounded = Math.Floor((value * 100) + 0.5) / 100;
        var normalized = rounded == 0 ? 0 : rounded;
        Span<char> buffer = stackalloc char[32];

        if (normalized.TryFormat(buffer, out var written, default, CultureInfo.InvariantCulture))
            _ = builder.Append(buffer[..written]);
        else
            _ = builder.Append(normalized.ToString(CultureInfo.InvariantCulture));
    }

    private static void AppendRun(StringBuilder builder, List<(double X, double Y)> run, bool stepped, bool smooth)
    {
        if (run.Count == 0)
            return;

        if (builder.Length > 0)
            _ = builder.Append(' ');

        _ = builder.Append('M');
        AppendCoord(builder, run[0].X);
        _ = builder.Append(' ');
        AppendCoord(builder, run[0].Y);

        AppendSegments(builder, run, stepped, smooth);
    }

    private static void AppendSegments(StringBuilder builder, List<(double X, double Y)> run, bool stepped, bool smooth)
    {
        if (stepped)
        {
            AppendSteps(builder, run);
            return;
        }

        for (var i = 1; i < run.Count; i++)
        {
            if (smooth)
            {
                AppendCurve(builder, run, i);
                continue;
            }

            _ = builder.Append(" L");
            AppendCoord(builder, run[i].X);
            _ = builder.Append(' ');
            AppendCoord(builder, run[i].Y);
        }
    }

    /// <summary>
    /// Step-after interpolation: each value holds across to the next point's x, where the step jumps to the new value so every point's
    /// marker sits on its corner.
    /// </summary>
    private static void AppendSteps(StringBuilder builder, List<(double X, double Y)> run)
    {
        if (run.Count < 2)
            return;

        for (var i = 1; i < run.Count; i++)
        {
            _ = builder.Append(" H");
            AppendCoord(builder, run[i].X);
            _ = builder.Append(" V");
            AppendCoord(builder, run[i].Y);
        }
    }

    /// <summary>One segment as a cubic whose handles follow the points on either side — a Catmull-Rom curve, which passes through every point.</summary>
    private static void AppendCurve(StringBuilder builder, List<(double X, double Y)> run, int index)
    {
        var before = Math.Max(0, index - 2);
        var after = Math.Min(run.Count - 1, index + 1);

        var firstX = run[index - 1].X + ((run[index].X - run[before].X) / 6);
        var firstY = run[index - 1].Y + ((run[index].Y - run[before].Y) / 6);
        var secondX = run[index].X - ((run[after].X - run[index - 1].X) / 6);
        var secondY = run[index].Y - ((run[after].Y - run[index - 1].Y) / 6);

        _ = builder.Append(" C");
        AppendCoord(builder, firstX);
        _ = builder.Append(' ');
        AppendCoord(builder, firstY);
        _ = builder.Append(' ');
        AppendCoord(builder, secondX);
        _ = builder.Append(' ');
        AppendCoord(builder, secondY);
        _ = builder.Append(' ');
        AppendCoord(builder, run[index].X);
        _ = builder.Append(' ');
        AppendCoord(builder, run[index].Y);
    }

    /// <summary>One unbroken stretch of the band: the tops from <paramref name="from"/> to <paramref name="to"/>, then the bases back.</summary>
    private static void AppendBand(StringBuilder builder, IReadOnlyList<ChartPoint> points, int from, int to, ChartScale x, ChartScale y, ChartPlot plot, bool stepped, bool smooth, double zero)
    {
        List<(double X, double Y)> top = [with(to - from + 1)];

        for (var i = from; i <= to; i++)
            top.Add((plot.X(x, points[i].X), plot.Y(y, points[i].Y!.Value)));

        AppendRun(builder, top, stepped, smooth);

        // Nothing under it: the band closes on the axis's zero, which is one straight edge whatever the line did.
        if (points[from].Base is null)
        {
            _ = builder.Append(" L");
            AppendCoord(builder, top[^1].X);
            _ = builder.Append(' ');
            AppendCoord(builder, zero);
            _ = builder.Append(" L");
            AppendCoord(builder, top[0].X);
            _ = builder.Append(' ');
            AppendCoord(builder, zero);
            _ = builder.Append(" Z");

            return;
        }

        List<(double X, double Y)> bottom = [with(top.Count)];

        for (var i = to; i >= from; i--)
            bottom.Add((plot.X(x, points[i].X), plot.Y(y, points[i].Base ?? 0)));

        _ = builder.Append(" L");
        AppendCoord(builder, bottom[0].X);
        _ = builder.Append(' ');
        AppendCoord(builder, bottom[0].Y);

        if (stepped)
            AppendReverseSteps(builder, bottom);
        else
            AppendSegments(builder, bottom, false, smooth);

        _ = builder.Append(" Z");
    }

    /// <summary>Walks a step-after run backward along a stacked band's base so the lower edge meets the series underneath without gaps.</summary>
    private static void AppendReverseSteps(StringBuilder builder, List<(double X, double Y)> bottom)
    {
        for (var i = 1; i < bottom.Count; i++)
        {
            _ = builder.Append(" V");
            AppendCoord(builder, bottom[i].Y);
            _ = builder.Append(" H");
            AppendCoord(builder, bottom[i].X);
        }
    }
}
