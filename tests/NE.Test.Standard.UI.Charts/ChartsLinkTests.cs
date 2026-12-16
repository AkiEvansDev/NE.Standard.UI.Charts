using System;
using System.Threading.Tasks;
using NE.Standard.UI.Application;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Components.BuiltIns.Layouts;
using NE.Standard.UI.Controllers;
using NE.Standard.UI.Primitives.Annotations;
using NE.Standard.UI.Startup;
using NE.Standard.UI.Web.Charts;
using NE.Standard.UI.Web.Startup;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// A chart whose own parts are presses — a legend that hides and shows series, a point's click — is a control a link may not hold; a
/// sparkline, with neither, stands in one.
/// </summary>
public sealed class ChartsLinkTests
{
    private const string Route = "/charts-link";

    [Fact]
    public async Task ALinkHoldingAChartWhoseLegendHidesSeriesIsRefused()
        => Assert.Contains("'card' links to an address and holds 'trend'", await RefusalAsync<LegendView>(), StringComparison.Ordinal);

    [Fact]
    public async Task ALinkHoldingAChartWhosePointsAreClickedIsRefused()
        => Assert.Contains("'card' links to an address and holds 'trend'", await RefusalAsync<PointClickView>(), StringComparison.Ordinal);

    [Fact]
    public async Task ALinkHoldingASparklineIsDrawn()
        => Assert.Contains("ui-chart", await RenderAsync<SparklineView>(), StringComparison.Ordinal);

    // Zoomable on a kind with no window moves nothing (ChartWindowWriteCheckTests); following the latest is no press either.
    [Fact]
    public void AZoomIsAPressOnlyOnAChartWithAWindow()
    {
        Assert.True(new LineChartComponent().SetLegend(UIChartLegendPlacement.None).SetZoomable(true).HasPressableParts);
        Assert.False(new LineChartComponent().SetLegend(UIChartLegendPlacement.None).SetFollowLatest(true).HasPressableParts);
        Assert.False(new PieChartComponent().SetLegend(UIChartLegendPlacement.None).SetZoomable(true).HasPressableParts);
        Assert.False(new ShareBarComponent().SetLegend(UIChartLegendPlacement.None).SetZoomable(true).HasPressableParts);
        Assert.False(new RadarChartComponent().SetLegend(UIChartLegendPlacement.None).SetZoomable(true).HasPressableParts);
    }

    private static async Task<string> RefusalAsync<TView>()
        where TView : UIViewBase, IUIViewDefinition, new()
    {
        Exception exception = await Assert.ThrowsAnyAsync<Exception>(RenderAsync<TView>).ConfigureAwait(true);
        var messages = string.Empty;

        for (Exception? at = exception; at is not null; at = at.InnerException)
            messages += at.Message + "\n";

        return messages;
    }

    private static Task<string> RenderAsync<TView>()
        where TView : UIViewBase, IUIViewDefinition, new()
        => RenderedView.RenderRouteAsync<LinkWebStartup<TView>, LinkUIStartup<TView>>(Route, services: static services => _ = services.AddCharts());

    private static LineChartComponent Trend()
        => new LineChartComponent("trend")
            .SetItems([new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }])
            .SetX(nameof(ChartsWordsRow.Name))
            .SetXAxis(UIChartAxis.Category())
            .AddSeries("west", "West", nameof(ChartsWordsRow.West));

    private sealed class LinkUIStartup<TView> : UIStartupBase
        where TView : UIViewBase, IUIViewDefinition, new()
    {
        protected override void ConfigureApplication(UIApplicationBuilder application)
            => _ = application.Route<TView, ChartsLinkController>(Route);
    }

    private sealed class LinkWebStartup<TView> : WebStartupBase<LinkUIStartup<TView>>
        where TView : UIViewBase, IUIViewDefinition, new();

    private sealed class LegendView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.link-legend";

        protected override IVisualComponent CreateContent()
            => new CardComponent("card").SetUrl("/trends").SetContent(Trend());
    }

    private sealed class PointClickView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.link-point-click";

        protected override IVisualComponent CreateContent()
            => new CardComponent("card").SetUrl("/trends").SetContent(Trend().SetLegend(UIChartLegendPlacement.None).OnPointClick(nameof(ChartsLinkController.Open)));
    }

    private sealed class SparklineView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.link-sparkline";

        protected override IVisualComponent CreateContent()
            => new CardComponent("card")
                .SetUrl("/trends")
                .SetContent(new SparklineComponent("trend")
                    .SetItems([new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }])
                    .SetX(nameof(ChartsWordsRow.Name))
                    .SetXAxis(UIChartAxis.Category())
                    .AddSeries("west", "West", nameof(ChartsWordsRow.West))
                );
    }
}

/// <summary>The command a chart's point runs, so that a refusal is the link's and not a missing command's.</summary>
internal sealed class ChartsLinkController : UIControllerBase
{
    [UICommand]
    public void Open()
    {
    }
}
