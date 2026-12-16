using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.Json;
using NE.Standard.UI.Charts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// The corpus both ports of the chart arithmetic are held to. The cases and their answers live in one file beside the browser's
/// own tests (<c>Client/tests/arithmetic-corpus.json</c>), which read it against <c>chart-*.ts</c>; these read the same file
/// against the C# side, so a change one port got and the other did not fails here.
/// </summary>
/// <remarks>
/// A moment is in the corpus too: both ports read it as the wall clock it is written with, since a round step has to land on a
/// round clock reading on both. A name is not, its number being the order the rows happened to arrive in.
/// </remarks>
public sealed class ChartArithmeticCorpusTests
{
    /// <summary>How close two numbers count as the same answer; a path string has to match exactly.</summary>
    private const double Tolerance = 1e-9;

    /// <summary>The box and the scales every path case is drawn in, so a case carries only what it is about.</summary>
    private static readonly ChartPlot Plot = new(0, 0, 100, 100);
    private static readonly ChartScale Scale = new(0, 10);

    private static readonly JsonDocument Corpus = JsonDocument.Parse(File.ReadAllText(CorpusPath()));

    [Fact]
    public void TheNumberAMomentIsReadAs()
    {
        foreach (JsonElement entry in Cases("moments"))
        {
            var read = ChartValues.TryToNumber(entry.GetProperty("text").GetString(), UIChartAxisKind.Time, null, out var number);
            var expected = Number(entry, "expected");

            Assert.Equal(expected is not null, read);

            if (expected is not null)
                Close(number, expected.Value, entry, "moment");
        }
    }

    [Fact]
    public void TheNumberAnXsTextIsReadAs()
    {
        foreach (JsonElement entry in Cases("texts"))
        {
            var read = ChartValues.TryToNumber(entry.GetProperty("text").GetString(), Kind(entry), [], out var number);
            var expected = Number(entry, "expected");

            Assert.True(read == (expected is not null), entry.GetProperty("case").GetString());

            if (expected is not null)
                Close(number, expected.Value, entry, "number");
        }
    }

    [Fact]
    public void TheRangeAnAxisCoversOverTheDataItWasGiven()
    {
        foreach (JsonElement entry in Cases("ranges"))
        {
            ChartScale resolved = ChartRange.Resolve(
                Axis(entry),
                Number(entry, "dataMin") ?? double.PositiveInfinity,
                Number(entry, "dataMax") ?? double.NegativeInfinity,
                entry.GetProperty("categories").GetInt32(),
                entry.GetProperty("includeZero").GetBoolean()
            );

            JsonElement expected = entry.GetProperty("expected");

            Close(resolved.Min, expected.GetProperty("min").GetDouble(), entry, "min");
            Close(resolved.Max, expected.GetProperty("max").GetDouble(), entry, "max");
            Assert.Equal(expected.GetProperty("logarithmic").GetBoolean(), resolved.Logarithmic);
        }
    }

    [Fact]
    public void TheStepARangeIsMarkedAtAndTheMarksThemselves()
    {
        foreach (JsonElement entry in Cases("steps"))
        {
            var step = ChartTicks.Step(Kind(entry), entry.GetProperty("min").GetDouble(), entry.GetProperty("max").GetDouble(), entry.GetProperty("count").GetInt32());

            Close(step, entry.GetProperty("expected").GetDouble(), entry, "step");
        }

        foreach (JsonElement entry in Cases("ticks"))
        {
            var marks = ChartTicks.Build(Kind(entry), ReadScale(entry.GetProperty("scale")), entry.GetProperty("count").GetInt32());
            double[] expected = [.. entry.GetProperty("expected").EnumerateArray().Select(static value => value.GetDouble())];

            Assert.Equal(expected.Length, marks.Length);

            for (var i = 0; i < marks.Length; i++)
                Close(marks[i], expected[i], entry, $"mark {i}");
        }

        foreach (JsonElement entry in Cases("formats"))
        {
            var format = ChartTicks.DefaultFormat(Kind(entry), entry.GetProperty("step").GetDouble());
            JsonElement expected = entry.GetProperty("expected");

            Assert.Equal(expected.ValueKind == JsonValueKind.Null ? null : expected.GetString(), format);
        }
    }

    [Fact]
    public void WhereAValueLandsInThePlotAndWhatStandsAtAShareOfTheRange()
    {
        foreach (JsonElement entry in Cases("places"))
        {
            ChartPlot plot = ReadPlot(entry.GetProperty("plot"));
            ChartScale scale = ReadScale(entry.GetProperty("scale"));
            var value = entry.GetProperty("value").GetDouble();

            Close(plot.X(scale, value), entry.GetProperty("expectedX").GetDouble(), entry, "x");
            Close(plot.Y(scale, value), entry.GetProperty("expectedY").GetDouble(), entry, "y");
            Close(plot.Down(scale, value), entry.GetProperty("expectedDown").GetDouble(), entry, "down");
        }

        foreach (JsonElement entry in Cases("shares"))
        {
            var value = ReadScale(entry.GetProperty("scale")).Value(entry.GetProperty("share").GetDouble());

            Close(value, entry.GetProperty("expected").GetDouble(), entry, "value");
        }

        foreach (JsonElement entry in Cases("withins"))
        {
            var value = ReadScale(entry.GetProperty("scale")).Within(entry.GetProperty("value").GetDouble());

            Close(value, entry.GetProperty("expected").GetDouble(), entry, "within");
        }

        foreach (JsonElement entry in Cases("coords"))
            Assert.Equal(entry.GetProperty("expected").GetString(), ChartPath.Coord(entry.GetProperty("value").GetDouble()));
    }

    [Fact]
    public void ThePathASeriesIsDrawnAs()
    {
        foreach (JsonElement entry in Cases("lines"))
        {
            var path = ChartPath.Line(Points(entry.GetProperty("points")), Scale, Scale, Plot, entry.GetProperty("stepped").GetBoolean(), entry.GetProperty("smooth").GetBoolean());

            Assert.Equal(entry.GetProperty("expected").GetString(), path);
        }

        foreach (JsonElement entry in Cases("areas"))
        {
            var path = ChartPath.Area(Points(entry.GetProperty("points")), Scale, Scale, Plot, entry.GetProperty("stepped").GetBoolean(), entry.GetProperty("smooth").GetBoolean());

            Assert.Equal(entry.GetProperty("expected").GetString(), path);
        }
    }

    [Fact]
    public void TheStraightPiecesALineAndARadarsShapeAreDrawnWith()
    {
        foreach (JsonElement entry in Cases("segments"))
        {
            IReadOnlyList<ChartSegment> segments = ChartPath.Segments(Points(entry.GetProperty("points")), ScaleOr(entry, "x"), ScaleOr(entry, "y"), Plot, entry.GetProperty("stepped").GetBoolean(), entry.GetProperty("smooth").GetBoolean());

            SameSegments(segments, entry);
        }

        foreach (JsonElement entry in Cases("curves"))
        {
            IReadOnlyList<ChartSegment> pieces = ChartPath.Segments(Points(entry.GetProperty("points")), ScaleOr(entry, "x"), ScaleOr(entry, "y"), Plot, false, true);
            JsonElement start = entry.GetProperty("expectedStart");
            JsonElement end = entry.GetProperty("expectedEnd");

            Assert.Equal(entry.GetProperty("expectedCount").GetInt32(), pieces.Count);
            Close(pieces[0].X1, start[0].GetDouble(), entry, "start x");
            Close(pieces[0].Y1, start[1].GetDouble(), entry, "start y");
            Close(pieces[^1].X2, end[0].GetDouble(), entry, "end x");
            Close(pieces[^1].Y2, end[1].GetDouble(), entry, "end y");
            Close(pieces.Max(static piece => Math.Sqrt(((piece.X2 - piece.X1) * (piece.X2 - piece.X1)) + ((piece.Y2 - piece.Y1) * (piece.Y2 - piece.Y1)))), entry.GetProperty("expectedLongest").GetDouble(), entry, "longest");

            for (var i = 1; i < pieces.Count; i++)
                Assert.True(pieces[i].X1 == pieces[i - 1].X2 && pieces[i].Y1 == pieces[i - 1].Y2, $"piece {i} starts where the one before ends");
        }

        foreach (JsonElement entry in Cases("edges"))
        {
            ChartSpot[] spots = [.. entry.GetProperty("spots").EnumerateArray().Select(static spot => new ChartSpot(spot.GetProperty("x").GetDouble(), spot.GetProperty("y").GetDouble()))];

            SameSegments(ChartRadar.Edges(spots), entry);
        }
    }

    private static void SameSegments(IReadOnlyList<ChartSegment> actual, JsonElement entry)
    {
        JsonElement expected = entry.GetProperty("expected");

        Assert.Equal(expected.GetArrayLength(), actual.Count);

        for (var i = 0; i < actual.Count; i++)
        {
            JsonElement piece = expected[i];

            Close(actual[i].X1, piece[0].GetDouble(), entry, $"{i} x1");
            Close(actual[i].Y1, piece[1].GetDouble(), entry, $"{i} y1");
            Close(actual[i].X2, piece[2].GetDouble(), entry, $"{i} x2");
            Close(actual[i].Y2, piece[3].GetDouble(), entry, $"{i} y2");
        }
    }

    [Fact]
    public void TheStackASeriesStandsOn()
    {
        foreach (JsonElement entry in Cases("stacks"))
        {
            IReadOnlyList<ChartPoint>[] series = [.. entry.GetProperty("series").EnumerateArray().Select(Points)];
            List<ChartPoint>[] stacked = ChartStacking.Stack(series);
            JsonElement expected = entry.GetProperty("expected");
            JsonElement bases = entry.GetProperty("bases");

            Assert.Equal(expected.GetArrayLength(), stacked.Length);

            for (var i = 0; i < stacked.Length; i++)
            {
                var values = Values(expected[i]);
                var stands = Values(bases[i]);

                Assert.Equal(values.Length, stacked[i].Count);

                for (var j = 0; j < values.Length; j++)
                {
                    Assert.Equal(values[j], stacked[i][j].Y);
                    Assert.Equal(stands[j], stacked[i][j].Base);
                }
            }
        }
    }

    [Fact]
    public void TheBandOneXOwnsAndTheBarsPlaceInIt()
    {
        foreach (JsonElement entry in Cases("bands"))
        {
            var band = ChartBars.Band(entry.GetProperty("length").GetDouble(), entry.GetProperty("slots").GetInt32());

            Close(band, entry.GetProperty("expected").GetDouble(), entry, "band");
        }

        foreach (JsonElement entry in Cases("slots"))
        {
            IReadOnlyList<ChartPoint>[] series = [.. entry.GetProperty("series").EnumerateArray().Select(Points)];

            Assert.Equal(entry.GetProperty("expected").GetInt32(), ChartBars.Slots(series, ReadScale(entry.GetProperty("band"))));
        }

        foreach (JsonElement entry in Cases("bars"))
        {
            ChartBar bar = ChartBars.Bar(
                entry.GetProperty("center").GetDouble(),
                entry.GetProperty("band").GetDouble(),
                entry.GetProperty("index").GetInt32(),
                entry.GetProperty("count").GetInt32(),
                entry.GetProperty("stacked").GetBoolean()
            );

            JsonElement expected = entry.GetProperty("expected");

            Close(bar.Start, expected.GetProperty("start").GetDouble(), entry, "start");
            Close(bar.Thickness, expected.GetProperty("thickness").GetDouble(), entry, "thickness");
        }
    }

    [Fact]
    public void TheTurnSharedOut()
    {
        foreach (JsonElement entry in Cases("sectors"))
        {
            double?[] values = [.. entry.GetProperty("values").EnumerateArray().Select(static value => value.ValueKind == JsonValueKind.Null ? (double?)null : value.GetDouble())];
            ChartSector[] sectors = ChartPie.Sectors(values);
            double[] shares = [.. entry.GetProperty("expectedShares").EnumerateArray().Select(static value => value.GetDouble())];

            Assert.Equal(shares.Length, sectors.Length);

            for (var i = 0; i < sectors.Length; i++)
                Close(sectors[i].Sweep / (Math.PI * 2), shares[i], entry, $"sector {i}");
        }
    }

    [Fact]
    public void AWholeSharedOutAlongALineAndWhatItIs()
    {
        foreach (JsonElement entry in Cases("wholes"))
        {
            double?[] values = [.. entry.GetProperty("values").EnumerateArray().Select(static value => value.ValueKind == JsonValueKind.Null ? (double?)null : value.GetDouble())];
            JsonElement given = entry.GetProperty("total");
            double? total = given.ValueKind == JsonValueKind.Null ? null : given.GetDouble();
            ChartShare[] parts = ChartShares.Parts(values, total);
            JsonElement[] expected = [.. entry.GetProperty("expectedParts").EnumerateArray()];

            Close(ChartShares.Whole(values, total), entry.GetProperty("expectedWhole").GetDouble(), entry, "whole");
            Assert.Equal(expected.Length, parts.Length);

            for (var i = 0; i < parts.Length; i++)
            {
                Close(parts[i].Start, expected[i][0].GetDouble(), entry, $"part {i} start");
                Close(parts[i].Length, expected[i][1].GetDouble(), entry, $"part {i} length");
            }
        }
    }

    [Fact]
    public void ARadarsSpokesHowFarAValueReachesAndTheShapeThroughThem()
    {
        foreach (JsonElement entry in Cases("spokes"))
        {
            IReadOnlyList<ChartPoint>[] series = [.. entry.GetProperty("series").EnumerateArray().Select(Points)];
            double[] expected = [.. entry.GetProperty("expected").EnumerateArray().Select(static value => value.GetDouble())];

            Assert.Equal(expected, ChartRadar.Spokes(series));
        }

        foreach (JsonElement entry in Cases("spokeAngles"))
        {
            var angle = ChartRadar.Angle(entry.GetProperty("index").GetInt32(), entry.GetProperty("count").GetInt32());

            Close(angle, entry.GetProperty("expected").GetDouble(), entry, "angle");
            Assert.Equal(entry.GetProperty("anchor").GetString(), ChartRadar.Anchor(angle));
        }

        foreach (JsonElement entry in Cases("radarReaches"))
        {
            var reach = ChartRadar.Reach(ReadScale(entry.GetProperty("scale")), Number(entry, "value"), entry.GetProperty("radius").GetDouble());

            Close(reach, entry.GetProperty("expected").GetDouble(), entry, "reach");
        }

        foreach (JsonElement entry in Cases("radarRadii"))
        {
            var radius = ChartRadar.Radius(entry.GetProperty("width").GetDouble(), entry.GetProperty("height").GetDouble(), entry.GetProperty("across").GetDouble(), entry.GetProperty("down").GetDouble());

            Close(radius, entry.GetProperty("expected").GetDouble(), entry, "radius");
        }

        foreach (JsonElement entry in Cases("ringLabels"))
        {
            JsonElement centre = entry.GetProperty("centre");
            JsonElement expected = entry.GetProperty("expected");
            ChartSpot spot = ChartRadar.RingLabel(new ChartSpot(centre.GetProperty("x").GetDouble(), centre.GetProperty("y").GetDouble()), entry.GetProperty("reach").GetDouble(), entry.GetProperty("count").GetInt32());

            Close(spot.X, expected.GetProperty("x").GetDouble(), entry, "x");
            Close(spot.Y, expected.GetProperty("y").GetDouble(), entry, "y");
        }

        foreach (JsonElement entry in Cases("outlines"))
        {
            ChartSpot[] spots = [.. entry.GetProperty("spots").EnumerateArray().Select(static spot => new ChartSpot(spot.GetProperty("x").GetDouble(), spot.GetProperty("y").GetDouble()))];

            Assert.Equal(entry.GetProperty("expected").GetString(), ChartRadar.Outline(spots));
        }
    }

    [Fact]
    public void HowWideAPointIsDrawnAndHowFarItAnswersThePointer()
    {
        foreach (JsonElement entry in Cases("radii"))
        {
            var radius = ChartBubbles.Radius(Number(entry, "size"), entry.GetProperty("min").GetDouble(), entry.GetProperty("max").GetDouble());

            Close(radius, entry.GetProperty("expected").GetDouble(), entry, "radius");
        }

        foreach (JsonElement entry in Cases("reaches"))
        {
            var reach = ChartBubbles.Reach(entry.GetProperty("radius").GetDouble());

            Close(reach, entry.GetProperty("expected").GetDouble(), entry, "reach");
        }

        Assert.Equal(4, ChartBubbles.PlainRadius);
    }

    [Fact]
    public void TheWindowTheViewerReadsAndWhatTheSeriesReachInsideIt()
    {
        foreach (JsonElement entry in Cases("windows"))
        {
            UIChartWindow window = new(entry.GetProperty("from").GetDouble(), entry.GetProperty("to").GetDouble());
            var min = entry.GetProperty("min").GetDouble();
            var max = entry.GetProperty("max").GetDouble();

            UIChartWindow moved = entry.GetProperty("op").GetString() switch
            {
                "clamp" => ChartWindow.Clamp(window, min, max),
                "zoom" => ChartWindow.Zoom(window, entry.GetProperty("at").GetDouble(), entry.GetProperty("factor").GetDouble(), min, max),
                "pan" => ChartWindow.Pan(window, entry.GetProperty("by").GetDouble(), min, max),
                _ => ChartWindow.Follow(window, min, max)
            };

            JsonElement expected = entry.GetProperty("expected");

            Close(moved.From, expected.GetProperty("from").GetDouble(), entry, "from");
            Close(moved.To, expected.GetProperty("to").GetDouble(), entry, "to");
        }

        foreach (JsonElement entry in Cases("extents"))
        {
            IReadOnlyList<ChartPoint>[] series = [.. entry.GetProperty("series").EnumerateArray().Select(Points)];
            JsonElement window = entry.GetProperty("window");
            UIChartWindow? view = window.ValueKind == JsonValueKind.Null
                ? null
                : new UIChartWindow(window.GetProperty("from").GetDouble(), window.GetProperty("to").GetDouble());

            (var min, var max) = ChartWindow.Extent(series, view);
            JsonElement expected = entry.GetProperty("expected");

            Close(min, expected.GetProperty("min").GetDouble(), entry, "min");
            Close(max, expected.GetProperty("max").GetDouble(), entry, "max");
        }
    }

    private static JsonElement.ArrayEnumerator Cases(string section)
    {
        JsonElement cases = Corpus.RootElement.GetProperty(section);

        Assert.True(cases.GetArrayLength() > 0, $"the corpus holds no {section}.");

        return cases.EnumerateArray();
    }

    private static void Close(double actual, double expected, JsonElement entry, string what)
    {
        var name = entry.TryGetProperty("case", out JsonElement said) ? said.GetString() : "case";

        Assert.True(Math.Abs(actual - expected) <= Tolerance, string.Create(CultureInfo.InvariantCulture, $"{name} ({what}): {actual} is not {expected}."));
    }

    private static UIChartAxis Axis(JsonElement entry)
        => new()
        {
            Kind = Kind(entry),
            Min = Number(entry, "min"),
            Max = Number(entry, "max"),
            TickCount = entry.GetProperty("ticks").GetInt32()
        };

    private static UIChartAxisKind Kind(JsonElement entry)
        => Enum.Parse<UIChartAxisKind>(entry.GetProperty("kind").GetString()!, ignoreCase: false);

    private static double? Number(JsonElement entry, string name)
    {
        JsonElement value = entry.GetProperty(name);

        return value.ValueKind == JsonValueKind.Null ? null : value.GetDouble();
    }

    private static double?[] Values(JsonElement entry)
        => [.. entry.EnumerateArray().Select(static value => value.ValueKind == JsonValueKind.Null ? (double?)null : value.GetDouble())];

    private static ChartScale ReadScale(JsonElement entry)
        => new(entry.GetProperty("min").GetDouble(), entry.GetProperty("max").GetDouble(), entry.GetProperty("logarithmic").GetBoolean());

    /// <summary>The scale a line case names for an axis — a window on x, a range on y — or the shared one where it names none.</summary>
    private static ChartScale ScaleOr(JsonElement entry, string axis)
        => entry.TryGetProperty(axis, out JsonElement scale) ? ReadScale(scale) : Scale;

    private static ChartPlot ReadPlot(JsonElement entry)
        => new(entry.GetProperty("left").GetDouble(), entry.GetProperty("top").GetDouble(), entry.GetProperty("width").GetDouble(), entry.GetProperty("height").GetDouble());

    private static IReadOnlyList<ChartPoint> Points(JsonElement entry)
    {
        List<ChartPoint> points = [with(entry.GetArrayLength())];

        foreach (JsonElement point in entry.EnumerateArray())
        {
            var x = point.GetProperty("x").GetDouble();

            double? stands = point.TryGetProperty("base", out JsonElement written) ? written.GetDouble() : null;

            points.Add(new ChartPoint(string.Create(CultureInfo.InvariantCulture, $"p{x}"), x, Number(point, "y"), Base: stands));
        }

        return points;
    }

    private static string CorpusPath()
        => Path.Combine(RepositoryPaths.Root(), "src", "NE.Standard.UI.Web.Charts", "Client", "tests", "arithmetic-corpus.json");
}
