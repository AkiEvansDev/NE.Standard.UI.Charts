using System;
using System.Threading.Tasks;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// A share bar's first frame: its parts one after another on whole pixels, a pixel apart, what they leave of the total as the empty
/// track, the total and the words over the bar on the root and its title; and a legend that is a table of each part's value and share,
/// a share bar's rest of its total its last row — a pie's legend too, with no rest.
/// </summary>
public sealed class ChartsShareRenderTests
{
    [Fact]
    public async Task ABarsPartsStandOnePixelApartAndWhatTheyLeaveOfItsTotalIsTheTrack()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<TotalView>();

        // 3 and 1 of 8 along the nominal 640: 0–240 and 240–320, each a pixel short of the piece after it, the rest from 320.
        Assert.Contains("class=\"ui-chart__segment\" x=\"0\" y=\"0\" width=\"239\" height=\"8\" data-ui-chart-point=\"north\" data-ui-chart-series=\"west\"", html, StringComparison.Ordinal);
        Assert.Contains("class=\"ui-chart__segment\" x=\"240\" y=\"0\" width=\"79\" height=\"8\" data-ui-chart-point=\"south\"", html, StringComparison.Ordinal);
        Assert.Contains("class=\"ui-chart__rest\" x=\"320\" y=\"0\" width=\"320\" height=\"8\"", html, StringComparison.Ordinal);
        Assert.Contains("preserveAspectRatio=\"none\"", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ABarWithNoTotalIsItsPartsEndToEndAndItsLastPartReachesTheEnd()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<PlainView>();

        Assert.Contains("class=\"ui-chart__segment\" x=\"480\" y=\"0\" width=\"160\"", html, StringComparison.Ordinal);
        Assert.DoesNotContain("ui-chart__rest", html, StringComparison.Ordinal);
        Assert.DoesNotContain("ui-chart__legend-rest", html, StringComparison.Ordinal);
        Assert.DoesNotContain("data-ui-chart-total", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ATotalIsOnTheRootAndABoundOneIsBoundThere()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<TotalView>();
        (var bound, _) = await ChartsWordsRenderTests.RenderAsync<BoundTotalView>();

        Assert.Contains("data-ui-chart-total=\"8\"", RenderedView.FirstTag(RenderedView.From(html, "ui-chart")), StringComparison.Ordinal);
        Assert.Contains("data-ui-bind-total", RenderedView.FirstTag(RenderedView.From(bound, "ui-chart")), StringComparison.Ordinal);
        Assert.Contains("ui-chart--share", RenderedView.FirstTag(RenderedView.From(html, "ui-chart")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task TheWordsOverTheBarAreItsTitleAndAreRecordedForASwitch()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<TotalView>();
        var title = RenderedView.From(html, "ui-chart__title");

        Assert.Contains("data-ui-into-title", RenderedView.FirstTag(title), StringComparison.Ordinal);
        Assert.StartsWith("Processor</div>", title[RenderedView.FirstTag(title).Length..], StringComparison.Ordinal);
    }

    [Fact]
    public async Task ATableLegendWritesEachPartsValueAndShareAndTheRestAsItsLastRow()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<TotalView>();
        var legend = RenderedView.From(html, "ui-chart__legend");

        Assert.StartsWith("<div class=\"ui-chart__legend ui-chart__legend--values\"", legend, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">North</span><span class=\"ui-chart__legend-value\">3</span><span class=\"ui-chart__legend-share\">37.5", legend, StringComparison.Ordinal);
        Assert.Contains("<div class=\"ui-chart__legend-rest\"><span class=\"ui-chart__legend-mark\"></span><span class=\"ui-chart__legend-caption\">Free space</span><span class=\"ui-chart__legend-value\">4</span><span class=\"ui-chart__legend-share\">50.0", legend, StringComparison.Ordinal);
        Assert.Contains("&quot;remainderCaption&quot;:&quot;test.free&quot;", RenderedView.FirstTag(RenderedView.From(html, "ui-chart")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task ARestNamedNothingIsThePackagesWordAndALegendNoTableWritesNoNumbers()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<UnnamedRestView>();

        Assert.Contains("<div class=\"ui-chart__legend-rest\"><span class=\"ui-chart__legend-mark\"></span><span class=\"ui-chart__legend-caption\">Remaining</span></div>", html, StringComparison.Ordinal);
        Assert.DoesNotContain("ui-chart__legend--values", html, StringComparison.Ordinal);
        Assert.DoesNotContain("ui-chart__legend-value", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ABarsLegendAtAnEdgeStandsUnderIt()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<UnnamedRestView>();

        Assert.Contains("ui-chart--legend-bottom", RenderedView.FirstTag(RenderedView.From(html, "ui-chart")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task APiesTableLegendWritesEachSectorsValueAndShareAndNoRest()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<PieValuesView>();

        Assert.Contains("<span class=\"ui-chart__legend-caption\">South</span><span class=\"ui-chart__legend-value\">1</span><span class=\"ui-chart__legend-share\">25.0", html, StringComparison.Ordinal);
        Assert.DoesNotContain("ui-chart__legend-rest", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ALegendWithConfiguredColumnsWritesItsClassAndCustomProperty()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<ColumnsLegendView>();
        var legend = RenderedView.From(html, "ui-chart__legend");

        Assert.Contains("ui-chart__legend--columns", RenderedView.FirstTag(legend), StringComparison.Ordinal);
        Assert.Contains("--ui-chart-legend-columns: 3", RenderedView.FirstTag(legend), StringComparison.Ordinal);
    }

    [Fact]
    public async Task AsContentOnRemainderCaptionKeepsWordsUntranslatedOnServerAndInModel()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<ContentRestView>();
        var legend = RenderedView.From(html, "ui-chart__legend");
        var rootTag = RenderedView.FirstTag(RenderedView.From(html, "ui-chart"));

        Assert.Contains("<span class=\"ui-chart__legend-caption\">test.free</span>", legend, StringComparison.Ordinal);
        Assert.DoesNotContain("Free space", legend, StringComparison.Ordinal);
        Assert.Contains("&quot;remainderCaption&quot;:&quot;test.free&quot;", rootTag, StringComparison.Ordinal);
        Assert.Contains("&quot;remainderIsContent&quot;:true", rootTag, StringComparison.Ordinal);
    }

    private static ChartsWordsRow[] Rows()
        =>
        [
            new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 0 },
            new ChartsWordsRow { Id = "south", Name = "South", West = 1, East = 0 }
        ];

    private sealed class TotalView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.share-total";

        protected override IVisualComponent CreateContent()
            => new ShareBarComponent("share")
                .SetItems(Rows())
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetTotal(8)
                .SetTitle("test.title")
                .SetRemainderCaption("test.free")
                .SetShowLegendValues(true);
    }

    private sealed class BoundTotalView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.share-bound-total";

        protected override IVisualComponent CreateContent()
            => new ShareBarComponent("share")
                .SetItems(Rows())
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .BindTotal(nameof(ChartsWordsController.Total));
    }

    private sealed class PlainView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.share-plain";

        protected override IVisualComponent CreateContent()
            => new ShareBarComponent("share")
                .SetItems(Rows())
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    private sealed class UnnamedRestView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.share-unnamed-rest";

        protected override IVisualComponent CreateContent()
            => new ShareBarComponent("share")
                .SetItems(Rows())
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetTotal(8)
                .SetLegend(UIChartLegendPlacement.End);
    }

    private sealed class PieValuesView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.pie-values";

        protected override IVisualComponent CreateContent()
            => new PieChartComponent("pie")
                .SetItems(Rows())
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetShowLegendValues(true);
    }

    private sealed class ColumnsLegendView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.share-columns";

        protected override IVisualComponent CreateContent()
            => new ShareBarComponent("share")
                .SetItems(Rows())
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetLegendColumns(3)
                .SetShowLegendValues(true);
    }

    private sealed class ContentRestView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.share-content-rest";

        protected override IVisualComponent CreateContent()
            => new ShareBarComponent("share")
                .SetItems(Rows())
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetTotal(8)
                .SetRemainderCaption("test.free")
                .AsContent(ShareBarComponent.RemainderCaptionProperty)
                .SetShowLegendValues(true);
    }
}
