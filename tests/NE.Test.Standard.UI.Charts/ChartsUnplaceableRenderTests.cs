using System;
using System.Threading.Tasks;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// What a chart has no place for: rows numbered from 0 under a logarithmic x axis are refused when the chart is drawn, as an axis
/// format it cannot write is; a gauge's reading no number holds is painted as none, the null it reaches the page as.
/// </summary>
public sealed class ChartsUnplaceableRenderTests
{
    [Fact]
    public async Task ALogarithmicXAxisWithNoXPathIsRefusedNamingTheChart()
    {
        InvalidOperationException refused = await Assert.ThrowsAsync<InvalidOperationException>(ChartsWordsRenderTests.RenderAsync<NumberedLogView>);

        Assert.Contains("'numbered'", refused.Message, StringComparison.Ordinal);
        Assert.Contains("SetX", refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ALogarithmicXAxisReadingItsXFromARowIsDrawn()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<PlacedLogView>();

        Assert.Contains("ui-chart__plot", html, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    [InlineData(double.NegativeInfinity)]
    public async Task AGaugeReadingNoNumberHoldsIsPaintedAsNone(double reading)
    {
        GaugeReading.Value = reading;

        (var html, _) = await ChartsWordsRenderTests.RenderAsync<ReadingGaugeView>();

        GaugeReading.Value = null;

        (var none, _) = await ChartsWordsRenderTests.RenderAsync<ReadingGaugeView>();

        Assert.Equal(none, html);
    }

    [Theory]
    [InlineData(double.NaN, 100d)]
    [InlineData(double.NegativeInfinity, 100d)]
    [InlineData(double.PositiveInfinity, 100d)]
    [InlineData(0d, double.PositiveInfinity)]
    [InlineData(0d, double.NegativeInfinity)]
    [InlineData(0d, double.NaN)]
    public void AGaugeRangeOrBandEndNoNumberHoldsIsRefused(double first, double second)
    {
        _ = Assert.Throws<ArgumentOutOfRangeException>(() => new GaugeComponent().SetRange(first, second));
        _ = Assert.Throws<ArgumentOutOfRangeException>(() => new GaugeComponent().AddBand(first, second));
    }

    [Fact]
    public void NonFiniteDonutShareIsRefusedAndOverflowingSharePartsDivideEvenly()
    {
        _ = Assert.Throws<ArgumentOutOfRangeException>(static () => new PieChartComponent().SetDonut(double.NaN));
        _ = Assert.Throws<ArgumentOutOfRangeException>(static () => new PieChartComponent().SetDonut(double.PositiveInfinity));

        Assert.Equal(ChartBubbles.PlainRadius, ChartBubbles.Radius(double.NaN, 0, 100));

        ChartShare[] parts = ChartShares.Parts([1e308, 1e308], null);

        Assert.Equal(0d, parts[0].Start, 9);
        Assert.Equal(0.5d, parts[0].Length, 9);
        Assert.Equal(0.5d, parts[1].Start, 9);
        Assert.Equal(0.5d, parts[1].Length, 9);
    }

    [Fact]
    public async Task NonFiniteAxisBoundsAndShareTotalsReadAsUnset()
    {
        AxisAndShareTotals.NonFinite = true;

        (var html, _) = await ChartsWordsRenderTests.RenderAsync<NonFiniteAxisAndShareView>();

        AxisAndShareTotals.NonFinite = false;

        (var unset, _) = await ChartsWordsRenderTests.RenderAsync<NonFiniteAxisAndShareView>();

        Assert.Equal(unset, html);
    }

    private sealed class NumberedLogView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.numbered-log";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("numbered")
                .SetItems([new ChartsWordsRow { Id = "a", Name = "1", West = 3, East = 4 }])
                .SetXAxis(UIChartAxis.Logarithmic())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    private sealed class PlacedLogView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.placed-log";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("placed")
                .SetItems([new ChartsWordsRow { Id = "a", Name = "1", West = 3, East = 4 }, new ChartsWordsRow { Id = "b", Name = "10", West = 5, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Logarithmic())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    /// <summary>The reading the next gauge is drawn with; a view is built by the host, so it reads it from here.</summary>
    private static class GaugeReading
    {
        public static double? Value { get; set; }
    }

    private sealed class ReadingGaugeView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.reading-gauge";

        protected override IVisualComponent CreateContent()
            => new GaugeComponent("gauge") { Value = GaugeReading.Value }.SetUnit("test.unit");
    }

    private static class AxisAndShareTotals
    {
        public static bool NonFinite { get; set; }
    }

    private sealed class NonFiniteAxisAndShareView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.non-finite-axis-share";

        protected override IVisualComponent CreateContent()
            => new NE.Standard.UI.Components.BuiltIns.Layouts.StackPanelComponent()
                .AddChild(new LineChartComponent("line")
                    .SetItems([new ChartsWordsRow { Id = "a", Name = "2", West = 4, East = 6 }])
                    .SetX(nameof(ChartsWordsRow.Name))
                    .SetYAxis(AxisAndShareTotals.NonFinite ? UIChartAxis.Linear(min: double.NaN, max: double.PositiveInfinity) : UIChartAxis.Linear())
                    .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                )
                .AddChild(new ShareBarComponent("share")
                {
                    Total = AxisAndShareTotals.NonFinite ? double.PositiveInfinity : null
                }
                    .SetItems([new ChartsWordsRow { Id = "a", Name = "North", West = 4, East = 6 }])
                    .SetX(nameof(ChartsWordsRow.Name))
                    .SetXAxis(UIChartAxis.Category())
                    .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                    .SetRemainderCaption("test.free")
                    .SetShowLegendValues(true)
                );
    }
}
