using System.Linq;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Web.Charts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// The server's reading of the rows into points, which <c>chart-rows.ts</c> repeats for a patch: the two must place every point alike.
/// </summary>
public sealed class ChartDataReaderTests
{
    [Fact]
    public void WithNoXPathARowIsNumberedByItsPlaceAmongTheRowsNotTheItems()
    {
        ChartRenderData data = ChartDataReader.Read(Spec(xPath: null), [new Reading(5), null, new Reading(6)]);

        Assert.Equal([0d, 1d], data.Series[0].Points.Select(static point => point.X));
        Assert.Equal(["0", "1"], data.Rows.Select(static row => (string?)row[1]));
    }

    [Fact]
    public void AnXPathStepsThroughTheRowsNestedProperties()
    {
        ChartRenderData data = ChartDataReader.Read(Spec(xPath: "At.Hour"), [new Reading(5) { At = new Moment(3) }, new Reading(6)]);

        // The row whose path breaks off is no point, not one at zero.
        ChartPoint point = Assert.Single(data.Series[0].Points);

        Assert.Equal(3, point.X);
        Assert.Equal(5, point.Y);
    }

    [Fact]
    public void AnItemThatIsNoRowStillHoldsItsSlotForThePagesChangesToCountBy()
    {
        ChartRenderData data = ChartDataReader.Read(Spec(xPath: "At.Hour"), [new Reading(5) { At = new Moment(1) }, null, new Reading(6), new Reading(7) { At = new Moment(2) }]);

        Assert.Equal([false, true, true, false], data.Slots.Select(static slot => slot is null));
        Assert.Equal(2, data.Rows.Count);
    }

    [Fact]
    public void OnALogarithmicAxisAValueAtZeroOrBelowIsAGapAndAnXThereNoPoint()
    {
        Reading[] items = [new(5) { At = new Moment(0) }, new(0.01) { At = new Moment(10) }, new(-5) { At = new Moment(100) }, new(0) { At = new Moment(1000) }];
        ChartRenderData data = ChartDataReader.Read(Spec(xPath: "At.Hour", UIChartAxisKind.Logarithmic), items);

        Assert.Equal([(10d, 0.01), (100d, null), (1000d, null)], data.Series[0].Points.Select(static point => (point.X, point.Y)));
        Assert.Equal((10d, 1000d, 0.01, 0.01), (data.XMin, data.XMax, data.YMin, data.YMax));
        // A row with no values, not an empty slot: with no x path a row's x is the count of rows before it, which an empty slot would
        // leave at zero for every row after; and the browser's patched rows keep it, so the server's first frame matches them.
        Assert.Equal(4, data.Rows.Count);
    }

    [Fact]
    public void WithNoXPathALogarithmicAxisLeavesTheRowAtPlaceZeroOutAndNumbersTheRestByTheirPlaces()
    {
        ChartRenderData data = ChartDataReader.Read(Spec(xPath: null, UIChartAxisKind.Logarithmic), [new Reading(5), new Reading(6), new Reading(7)]);

        Assert.Equal([1d, 2d], data.Series[0].Points.Select(static point => point.X));
        Assert.Equal(["0", "1", "2"], data.Rows.Select(static row => (string?)row[1]));
    }

    private static ChartSpec Spec(string? xPath, UIChartAxisKind kind = UIChartAxisKind.Linear)
        => new()
        {
            Kind = "line",
            XAxis = new UIChartAxis { Kind = kind },
            YAxis = new UIChartAxis { Kind = kind },
            Series = [new UIChartSeries { Key = "value", ValuePath = nameof(Reading.Value) }],
            XPath = xPath
        };

    [Fact]
    public void TypedExpressionSelectorsConfigureChartAndSeriesPaths()
    {
        ScatterChartComponent chart = new ScatterChartComponent()
            .SetX<Reading>(static x => x.At!.Hour)
            .SetSeriesPath<Reading>(static x => x.Group, translate: true)
            .SetValuePath<Reading>(static x => x.Value)
            .AddSeries<Reading>("primary", "Primary", static x => x.Value, static x => x.Weight);

        Assert.Equal("At.Hour", chart.XPath);
        Assert.Equal("Group", chart.SeriesPath);
        Assert.True(chart.TranslateSeriesNames);
        Assert.Equal("Value", chart.ValuePath);
        Assert.Equal("Value", chart.Series[0].ValuePath);
        Assert.Equal("Weight", chart.Series[0].SizePath);
    }

    private sealed record Reading(double Value)
    {
        public Moment? At { get; init; }
        public string Group { get; init; } = string.Empty;
        public double Weight { get; init; }
    }

    private sealed record Moment(int Hour);
}
