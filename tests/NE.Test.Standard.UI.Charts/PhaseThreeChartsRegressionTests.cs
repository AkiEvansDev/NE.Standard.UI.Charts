using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Components.BuiltIns.Layouts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>Regression tests for Phase 3 Charts arithmetic clamping, radar 2-spoke edges, and gauge validation/wide-range rendering.</summary>
public sealed class PhaseThreeChartsRegressionTests
{
    [Fact]
    public void ChartStackingClampsOverflowAndSkipsNonFiniteReadings()
    {
        ChartPoint[][] series =
        [
            [new("a", 0, 1e308), new("b", 1, double.NaN)],
            [new("a", 0, 1e308), new("b", 1, 4)]
        ];

        List<ChartPoint>[] stacked = ChartStacking.Stack(series);

        Assert.Equal(double.MaxValue, stacked[1][0].Y);
        Assert.Null(stacked[0][1].Y);
        Assert.Equal(4d, stacked[1][1].Y);
        Assert.Equal(0d, stacked[1][1].Base);
    }

    [Fact]
    public void ChartRadarReachIgnoresNonFiniteReadingsAndTwoSpokeEdgesEmitSingleSegment()
    {
        ChartScale scale = new(0, 100);

        Assert.Equal(0d, ChartRadar.Reach(scale, double.NaN, 50));
        Assert.Equal(0d, ChartRadar.Reach(scale, double.PositiveInfinity, 50));

        IReadOnlyList<ChartSegment> edges = ChartRadar.Edges([new(0, -10), new(0, 10)]);
        ChartSegment edge = Assert.Single(edges);

        Assert.Equal(new ChartSegment(0, -10, 0, 10), edge);
    }

    [Fact]
    public async Task GaugeRendersWideRangeBandsWithoutOverflow()
    {
        GaugeComponent gauge = new("gauge");

        _ = Assert.Throws<ArgumentOutOfRangeException>(() => gauge.SetRange(100, 10));
        _ = Assert.Throws<ArgumentOutOfRangeException>(() => gauge.AddBand(50, 10));

        (var html, _) = await ChartsWordsRenderTests.RenderAsync<WideGaugeView>();

        Assert.Contains("--ui-arc-from: 0; --ui-arc-to: 0.5;", html, StringComparison.Ordinal);
        Assert.Contains("--ui-arc-from: 0.5; --ui-arc-to: 1;", html, StringComparison.Ordinal);
    }

    private sealed class WideGaugeView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.wide-gauge";

        protected override IVisualComponent CreateContent()
            => new ContainerComponent()
                .AddChild(new GaugeComponent("wide")
                    .SetRange(-1e308, 1e308)
                    .AddBand(-1e308, 0)
                    .AddBand(0, 1e308)
                    .SetValue(0)
                );
    }
}
