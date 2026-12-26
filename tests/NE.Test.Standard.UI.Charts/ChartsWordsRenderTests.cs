using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using NE.Standard.UI.Abstractions.Binding;
using NE.Standard.UI.Application;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Controllers;
using NE.Standard.UI.Primitives.Annotations;
using NE.Standard.UI.Primitives.Localization;
using NE.Standard.UI.Primitives.Text;
using NE.Standard.UI.Startup;
using NE.Standard.UI.Web.Abstractions.Rendering;
using NE.Standard.UI.Web.Charts;
using NE.Standard.UI.Web.Startup;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// What a chart hands the page for a language switch: a donut's centre and a gauge's title and unit recorded or bound as any
/// property's words are, on elements of their own, and the separators as the package's words; a donut's centre hidden from the first
/// paint where the empty word stands in its place; a translating axis's names in the page's words, its rows still the keys.
/// </summary>
public sealed class ChartsWordsRenderTests
{
    private const string Route = "/chart";

    [Fact]
    public async Task AGaugesUnitIsRecordedByItsKeyBesideTheNumberAndShowsItsWords()
    {
        (var html, WebRenderMetadata metadata) = await RenderAsync<GaugeView>();
        var unit = RenderedView.From(html, "ui-gauge__unit");

        Assert.Contains(metadata.Words, static word => Equals(word.Key, "test.unit"));
        Assert.Contains("data-ui-into-unit", RenderedView.FirstTag(unit), StringComparison.Ordinal);
        Assert.StartsWith(" per cent</span>", unit[RenderedView.FirstTag(unit).Length..], StringComparison.Ordinal);
        Assert.Contains(">5</span>", RenderedView.From(html, "ui-gauge__number"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task ABoundGaugeUnitIsBoundOnItsOwnElement()
    {
        (var html, _) = await RenderAsync<BoundGaugeView>();

        Assert.Contains("data-ui-bind-unit", RenderedView.FirstTag(RenderedView.From(html, "ui-gauge__unit")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task AGaugesTitleIsRecordedByItsKeyWhereItsWordsAre()
    {
        (var html, WebRenderMetadata metadata) = await RenderAsync<GaugeView>();
        var title = RenderedView.From(html, "ui-gauge__title");

        Assert.Contains(metadata.Words, static word => Equals(word.Key, "test.title"));
        Assert.Contains("data-ui-into-title", RenderedView.FirstTag(title), StringComparison.Ordinal);
        Assert.StartsWith("Processor</span>", title[RenderedView.FirstTag(title).Length..], StringComparison.Ordinal);
    }

    [Fact]
    public async Task ABoundGaugeTitleIsBoundOnItsOwnElement()
    {
        (var html, _) = await RenderAsync<BoundGaugeView>();

        Assert.Contains("data-ui-bind-title", RenderedView.FirstTag(RenderedView.From(html, "ui-gauge__title")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task ADonutsCentreIsRecordedByItsKeyWhereItsWordsAre()
    {
        (var html, WebRenderMetadata metadata) = await RenderAsync<DonutView>();
        var centre = RenderedView.From(html, "ui-chart__centre");

        Assert.Contains(metadata.Words, static word => Equals(word.Key, "test.centre"));
        Assert.Contains("data-ui-into-centre-caption", RenderedView.FirstTag(centre), StringComparison.Ordinal);
        Assert.StartsWith("A month</span>", centre[RenderedView.FirstTag(centre).Length..], StringComparison.Ordinal);
        Assert.DoesNotContain("centreCaption", RenderedView.FirstTag(RenderedView.From(html, "ui-chart")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task ABlankBoundAccessibleNameLeavesTheSeriesCanvasLabelAndOmitsNamedMark()
    {
        (var html, WebRenderMetadata metadata) = await RenderAsync<BoundAccessibleNameChartView>();
        var rootTag = RenderedView.FirstTag(RenderedView.From(html, "ui-chart"));
        var canvasTag = RenderedView.FirstTag(RenderedView.From(html, "ui-chart__canvas"));

        Assert.DoesNotContain(ChartComponentRendererBase.NamedAttribute, rootTag, StringComparison.Ordinal);
        Assert.Contains("aria-label=\"", canvasTag, StringComparison.Ordinal);
        Assert.Contains(
            metadata.PropertyDefinitions,
            static definition => definition.PropertyName == IAccessibleNameComponent.AccessibleNameProperty.Name
                && definition.Operations.Count == 1
                && definition.Operations[0].Kind == ChartComponentRendererBase.CanvasNameOperationKind
        );
    }

    [Fact]
    public async Task ABoundDonutCentreIsBoundOnItsOwnElement()
    {
        (var html, _) = await RenderAsync<BoundDonutView>();

        Assert.Contains("data-ui-bind-centre-caption", RenderedView.FirstTag(RenderedView.From(html, "ui-chart__centre")), StringComparison.Ordinal);
    }

    [Fact]
    public async Task AnEmptyDonutsCentreIsHiddenUnderTheEmptyWord()
    {
        (var full, _) = await RenderAsync<DonutView>();
        (var empty, _) = await RenderAsync<EmptyDonutView>();

        Assert.DoesNotContain("ui-chart__centre--hidden", full, StringComparison.Ordinal);
        Assert.Contains("ui-chart__centre--hidden", RenderedView.FirstTag(RenderedView.From(empty, "ui-chart__centre")), StringComparison.Ordinal);
        Assert.Contains("ui-chart__empty", empty, StringComparison.Ordinal);
    }

    [Fact]
    public async Task APieWithNoHoleWritesNoCentre()
    {
        (var html, _) = await RenderAsync<PieView>();

        Assert.DoesNotContain("ui-chart__centre", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task APointsTooltipAndTheCanvasNameAreThePackagesWords()
    {
        (var html, _) = await RenderAsync<LineView>();

        Assert.Contains("data-ui-tooltip=\"West at North is 3\"", html, StringComparison.Ordinal);
        Assert.Contains("aria-label=\"West and East\"", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task APointsCaptionWithMarkupsCharactersReadsAsWritten()
    {
        (var html, _) = await RenderAsync<MarkupView>();
        var start = html.IndexOf("data-ui-tooltip=\"", StringComparison.Ordinal) + "data-ui-tooltip=\"".Length;
        var words = html[start..html.IndexOf('"', start, StringComparison.Ordinal)];

        Assert.Equal("a*b_c at x`1` is 3", UIInlineMarkup.ToPlainText(words));
        // The arguments escaped as the framework escapes a phrase's text where its words read as markup, the template's own left.
        Assert.Equal($"{UIInlineMarkup.Escape("a*b_c")} at {UIInlineMarkup.Escape("x`1`")} is 3", words);
    }

    [Fact]
    public async Task ASectorsTooltipIsAPointsWordsNamingItsSeries()
    {
        (var html, _) = await RenderAsync<PieView>();

        Assert.Contains("data-ui-chart-tooltip=\"West at North is 3.0\"", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ATranslatingAxisNamesASectorInThePagesWordsAndANameNoWordAnswersAsWritten()
    {
        (var html, _) = await RenderAsync<TranslatedPieView>();

        Assert.Contains("data-ui-chart-tooltip=\"West at Northern is 3.0\"", html, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">Northern</span>", html, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">South</span>", html, StringComparison.Ordinal);
        Assert.Contains("aria-label=\"Northern and South\"", html, StringComparison.Ordinal);
        Assert.DoesNotContain(">test.north<", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ATranslatingAxisWritesItsTicksAndAPointsWordsInThePagesWordsAndTellsThePageToTranslateThem()
    {
        (var html, _) = await RenderAsync<TranslatedLineView>();

        Assert.Contains(">Northern</text>", html, StringComparison.Ordinal);
        Assert.Contains("data-ui-tooltip=\"West at Northern is 3\"", html, StringComparison.Ordinal);
        // The rows still carry the key, which the page translates again at every draw.
        Assert.Contains("&quot;test.north&quot;", html, StringComparison.Ordinal);
        Assert.Contains("&quot;translate&quot;:true", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task AnAxisWithoutTheFlagWritesItsNamesAsTheRowsHoldThem()
    {
        (var html, _) = await RenderAsync<KeyedLineView>();

        Assert.Contains(">test.north</text>", html, StringComparison.Ordinal);
        Assert.Contains("data-ui-tooltip=\"West at test.north is 3\"", html, StringComparison.Ordinal);
        Assert.DoesNotContain("Northern", html, StringComparison.Ordinal);
    }

    /// <summary>A caption that is a key with arguments is drawn in the page's words, and handed the page as its phrase for a switch.</summary>
    [Fact]
    public async Task AKeyedCaptionIsFilledFromItsArgumentsAndHandedThePageAsItsPhrase()
    {
        (var html, _) = await RenderAsync<PhraseCaptionLineView>();

        Assert.Contains(">Power in kW</text>", html, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">The west side</span>", html, StringComparison.Ordinal);
        Assert.Contains("&quot;key&quot;:&quot;test.axis&quot;", html, StringComparison.Ordinal);
        Assert.Contains("&quot;key&quot;:&quot;test.side&quot;", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ATranslatingSeriesPathWritesSeriesNamesInThePagesWordsWhileKeepingSeriesKeysRaw()
    {
        (var html, _) = await RenderAsync<TranslatedSeriesPathView>();

        Assert.Contains("data-ui-chart-series=\"test.west\"", html, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">West</span>", html, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">Custom</span>", html, StringComparison.Ordinal);
        Assert.Contains("data-ui-tooltip=\"West at North is 3\"", html, StringComparison.Ordinal);
        Assert.Contains("aria-label=\"West and Custom\"", html, StringComparison.Ordinal);
        Assert.Contains("&quot;translateSeriesNames&quot;:true", html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task HideEmptySeriesOmitsEmptySeriesFromLegendAndSpokenLabelWhilePreservingColoursAndZeroReadings()
    {
        (var baselineHtml, _) = await RenderAsync<EmptySeriesBaselineView>();
        (var hiddenHtml, _) = await RenderAsync<HiddenEmptySeriesView>();
        (var allEmptyHtml, _) = await RenderAsync<AllHiddenEmptySeriesView>();

        Assert.Contains("data-ui-chart-series=\"empty\"", RenderedView.From(baselineHtml, "ui-chart__legend"), StringComparison.Ordinal);
        Assert.DoesNotContain("data-ui-chart-series=\"empty\"", RenderedView.From(hiddenHtml, "ui-chart__legend"), StringComparison.Ordinal);
        Assert.Contains("data-ui-chart-series=\"east\"", RenderedView.From(hiddenHtml, "ui-chart__legend"), StringComparison.Ordinal);
        Assert.Contains("data-ui-chart-series=\"zero\"", RenderedView.From(hiddenHtml, "ui-chart__legend"), StringComparison.Ordinal);
        Assert.Contains("aria-label=\"East and Zero\"", hiddenHtml, StringComparison.Ordinal);

        // The colour slot of 'east' (index 1) must match the baseline chart where 'empty' (index 0) was also listed.
        Assert.Equal(LegendButtonTag(baselineHtml, "east"), LegendButtonTag(hiddenHtml, "east"));

        Assert.DoesNotContain("ui-chart__legend", allEmptyHtml, StringComparison.Ordinal);
    }

    [Fact]
    public async Task AStackedBarChartSkipsZeroRectsWhileAnUnstackedBarChartKeepsItsZeroHairline()
    {
        (var stackedHtml, _) = await RenderAsync<StackedZeroBarView>();
        (var unstackedHtml, _) = await RenderAsync<UnstackedZeroBarView>();

        Assert.Contains("data-ui-chart-point=\"nonzero\"", stackedHtml, StringComparison.Ordinal);
        Assert.DoesNotContain("data-ui-chart-point=\"zero\"", stackedHtml, StringComparison.Ordinal);
        Assert.Contains("data-ui-chart-point=\"zero\"", unstackedHtml, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ContentAxesAndSeriesKeepAuthorTextAndKeysUntranslatedWhileStillResolvingExplicitPhrases()
    {
        (var html, _) = await RenderAsync<ContentAxisAndSeriesView>();

        Assert.Contains(">test.title</text>", html, StringComparison.Ordinal);
        Assert.Contains(">Power in kW</text>", html, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">test.west</span>", html, StringComparison.Ordinal);
        Assert.Contains("<span class=\"ui-chart__legend-caption\">test.east</span>", html, StringComparison.Ordinal);
        Assert.Contains("data-ui-tooltip=\"test.west at North is 3\"", html, StringComparison.Ordinal);
        Assert.Contains("aria-label=\"test.west and test.east\"", html, StringComparison.Ordinal);
        Assert.Contains("&quot;isContent&quot;:true", RenderedView.FirstTag(RenderedView.From(html, "ui-chart")), StringComparison.Ordinal);
    }

    private static string LegendButtonTag(string html, string seriesKey)
    {
        var legend = RenderedView.From(html, "ui-chart__legend");
        var marker = $"data-ui-chart-series=\"{seriesKey}\"";
        var at = legend.IndexOf(marker, StringComparison.Ordinal);
        var open = legend.LastIndexOf("<button", at, StringComparison.Ordinal);
        var close = legend.IndexOf('>', at, StringComparison.Ordinal);

        return legend[open..(close + 1)];
    }

    [Fact]
    public async Task AChartsAndAGaugesPacksAreMarkedThePagesSoASwitchWritesThemAgain()
    {
        (var gaugeHtml, _) = await RenderAsync<GaugeView>();
        (var lineHtml, _) = await RenderAsync<LineView>();
        var gauge = RenderedView.FirstTag(RenderedView.From(gaugeHtml, "ui-gauge"));
        var chart = RenderedView.FirstTag(RenderedView.From(lineHtml, "ui-chart"));

        Assert.Contains(WebAttributes.NumberCulture, gauge, StringComparison.Ordinal);
        Assert.Contains(WebAttributes.PageCulture, gauge, StringComparison.Ordinal);
        Assert.Contains(WebAttributes.NumberCulture, chart, StringComparison.Ordinal);
        Assert.Contains(WebAttributes.TemporalCulture, chart, StringComparison.Ordinal);
        Assert.Contains(WebAttributes.PageCulture, chart, StringComparison.Ordinal);
    }

    internal static Task<(string Html, WebRenderMetadata Metadata)> RenderAsync<TView>()
        where TView : UIViewBase, IUIViewDefinition, new()
        => RenderedView.RenderRouteResultAsync<ChartsWebStartup<TView>, ChartsUIStartup<TView>>(Route, services: static services => _ = services.AddCharts());

    /// <summary>Two languages, so a static word is recorded for a switch, and English words unlike their keys.</summary>
    private sealed class ChartsUIStartup<TView> : UIStartupBase
        where TView : UIViewBase, IUIViewDefinition, new()
    {
        protected override void ConfigureApplication(UIApplicationBuilder application)
        {
            _ = application.AddLocalizationSource(new Dictionary<string, IReadOnlyDictionary<string, string>>
            {
                ["en"] = new Dictionary<string, string>
                {
                    ["test.title"] = "Processor",
                    ["test.unit"] = " per cent",
                    ["test.centre"] = "A month",
                    ["test.west"] = "West",
                    ["test.east"] = "East",
                    ["test.zero"] = "Zero",
                    ["test.markup"] = "a*b_c",
                    ["test.north"] = "Northern",
                    ["test.free"] = "Free space",
                    ["test.axis"] = "Power in {unit}",
                    ["test.side"] = "The {side} side",
                    [ChartsStrings.Point] = "{series} at {x} is {y}",
                    [ChartsStrings.List] = "{list} and {next}"
                },
                ["zh-Hans"] = new Dictionary<string, string> { ["test.title"] = "处理器" }
            });

            _ = application.Route<TView, ChartsWordsController>(Route);
        }
    }

    private sealed class ChartsWebStartup<TView> : WebStartupBase<ChartsUIStartup<TView>>
        where TView : UIViewBase, IUIViewDefinition, new();

    private sealed class GaugeView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.gauge";

        protected override IVisualComponent CreateContent()
            => new GaugeComponent("gauge").SetValue(5).SetTitle("test.title").SetUnit("test.unit");
    }

    private sealed class BoundGaugeView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.bound-gauge";

        protected override IVisualComponent CreateContent()
            => new GaugeComponent("gauge").SetValue(5).BindTitle(nameof(ChartsWordsController.Caption)).BindUnit(nameof(ChartsWordsController.Unit));
    }

    private sealed class DonutView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.donut";

        protected override IVisualComponent CreateContent()
            => new PieChartComponent("donut")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetDonut(0.5)
                .SetCentreCaption("test.centre");
    }

    private sealed class BoundDonutView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.bound-donut";

        protected override IVisualComponent CreateContent()
            => new PieChartComponent("donut")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetDonut(0.5)
                .BindCentreCaption(nameof(ChartsWordsController.Caption));
    }

    private sealed class EmptyDonutView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.empty-donut";

        protected override IVisualComponent CreateContent()
            => new PieChartComponent("donut")
                .SetItems([])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetDonut(0.5)
                .SetCentreCaption("test.centre");
    }

    private sealed class PieView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.pie";

        protected override IVisualComponent CreateContent()
            => new PieChartComponent("pie")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .SetCentreCaption("test.centre");
    }

    private sealed class TranslatedPieView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.translated-pie";

        protected override IVisualComponent CreateContent()
            => new PieChartComponent("pie")
                .SetItems([
                    new ChartsWordsRow { Id = "north", Name = "test.north", West = 3, East = 4 },
                    new ChartsWordsRow { Id = "south", Name = "South", West = 5, East = 6 }
                ])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category(translate: true))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    private sealed class TranslatedLineView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.translated-line";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "test.north", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category(translate: true))
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    private sealed class PhraseCaptionLineView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.phrase-caption-line";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(UIPhrase.Of("test.axis", ("unit", "kW")), format: "N0"))
                .AddSeries("west", UIPhrase.Of("test.side", ("side", "west")), nameof(ChartsWordsRow.West))
                .SetLegend(UIChartLegendPlacement.Bottom);
    }

    private sealed class KeyedLineView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.keyed-line";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "test.north", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    private sealed class MarkupView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.markup";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "x`1`", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.markup", nameof(ChartsWordsRow.West));
    }

    private sealed class LineView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.line";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West))
                .AddSeries("east", "test.east", nameof(ChartsWordsRow.East));
    }

    private sealed class TranslatedSeriesPathView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.translated-series-path";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([
                    new ChartsLongWordsRow { Id = "r1", Name = "North", Series = "test.west", Value = 3 },
                    new ChartsLongWordsRow { Id = "r2", Name = "North", Series = "Custom", Value = 5 }
                ])
                .SetX(nameof(ChartsLongWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetYAxis(UIChartAxis.Linear(format: "N0"))
                .SetSeriesPath(nameof(ChartsLongWordsRow.Series), translate: true)
                .SetValuePath(nameof(ChartsLongWordsRow.Value));
    }

    private sealed class EmptySeriesBaselineView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.empty-series-baseline";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([new ChartsSparseWordsRow { Id = "north", Name = "North", Empty = null, East = 4, Zero = 0 }])
                .SetX(nameof(ChartsSparseWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("empty", "test.west", nameof(ChartsSparseWordsRow.Empty))
                .AddSeries("east", "test.east", nameof(ChartsSparseWordsRow.East))
                .AddSeries("zero", "test.zero", nameof(ChartsSparseWordsRow.Zero));
    }

    private sealed class HiddenEmptySeriesView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.hidden-empty-series";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([new ChartsSparseWordsRow { Id = "north", Name = "North", Empty = null, East = 4, Zero = 0 }])
                .SetX(nameof(ChartsSparseWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetHideEmptySeries()
                .AddSeries("empty", "test.west", nameof(ChartsSparseWordsRow.Empty))
                .AddSeries("east", "test.east", nameof(ChartsSparseWordsRow.East))
                .AddSeries("zero", "test.zero", nameof(ChartsSparseWordsRow.Zero));
    }

    private sealed class AllHiddenEmptySeriesView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.all-hidden-empty-series";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([])
                .SetX(nameof(ChartsSparseWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetHideEmptySeries()
                .AddSeries("empty", "test.west", nameof(ChartsSparseWordsRow.Empty));
    }

    private sealed class StackedZeroBarView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.stacked-zero-bar";

        protected override IVisualComponent CreateContent()
            => new BarChartComponent("bar")
                .SetItems([
                    new ChartsWordsRow { Id = "nonzero", Name = "North", West = 4, East = 2 },
                    new ChartsWordsRow { Id = "zero", Name = "South", West = 0, East = 0 }
                ])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .SetStacked(true)
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    private sealed class UnstackedZeroBarView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.unstacked-zero-bar";

        protected override IVisualComponent CreateContent()
            => new BarChartComponent("bar")
                .SetItems([
                    new ChartsWordsRow { Id = "nonzero", Name = "North", West = 4, East = 2 },
                    new ChartsWordsRow { Id = "zero", Name = "South", West = 0, East = 0 }
                ])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }

    private sealed class ContentAxisAndSeriesView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.content-axis-series";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("line")
                .SetItems([
                    new ChartsLongWordsRow { Id = "r1", Name = "North", Series = "test.west", Value = 3 },
                    new ChartsLongWordsRow { Id = "r2", Name = "North", Series = "test.east", Value = 5 }
                ])
                .SetX(nameof(ChartsLongWordsRow.Name))
                .SetXAxis(UIChartAxis.Category("test.title").AsContent())
                .SetYAxis(UIChartAxis.Linear(UIPhrase.Of("test.axis", ("unit", "kW")), format: "N0").AsContent())
                .SetSeriesPath(nameof(ChartsLongWordsRow.Series), translate: true)
                .SetValuePath(nameof(ChartsLongWordsRow.Value))
                .AddSeries(new UIChartSeries { Key = "test.west", Caption = "test.west" }.AsContent())
                .AddSeries(new UIChartSeries { Key = "test.east" }.AsContent());
    }

    private sealed class BoundAccessibleNameChartView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.bound-accessible-name";

        protected override IVisualComponent CreateContent()
            => new LineChartComponent("chart")
                .BindAccessibleName(nameof(ChartsWordsController.Caption))
                .SetItems([new ChartsWordsRow { Id = "r1", Name = "Jan", West = 4, East = 8 }])
                .SetX(nameof(ChartsWordsRow.Name))
                .SetXAxis(UIChartAxis.Category())
                .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));
    }
}

/// <summary>A controller the rendered test views bind against; the render reads no session's values.</summary>
internal sealed partial class ChartsWordsController : UIControllerBase
{
    [RecursiveMember]
    public partial string? Caption { get; set; }

    [RecursiveMember]
    public partial string? Unit { get; set; }

    [RecursiveMember]
    public partial double? Total { get; set; }
}

/// <summary>One row of a test chart: a name on the x axis and a value for each of two series.</summary>
internal sealed class ChartsWordsRow : IBindableItem
{
    public required string Id { get; init; }

    public required string Name { get; init; }

    public required double West { get; init; }

    public required double East { get; init; }
}

internal sealed class ChartsLongWordsRow : IBindableItem
{
    public required string Id { get; init; }

    public required string Name { get; init; }

    public required string Series { get; init; }

    public required double Value { get; init; }
}

internal sealed class ChartsSparseWordsRow : IBindableItem
{
    public required string Id { get; init; }

    public required string Name { get; init; }

    public double? Empty { get; init; }

    public double? East { get; init; }

    public double? Zero { get; init; }
}
