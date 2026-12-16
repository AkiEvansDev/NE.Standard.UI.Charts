using System;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Components.BuiltIns.Layouts;
using NE.Standard.UI.Primitives.Styling;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// What each chart's renderer reads where the author said nothing — a tooltip, markers, a straight line, no stacking, no hole, a
/// gauge's 0 to 100 in whole numbers — and what it reads once said: a bar chart's orientation on the wire among them.
/// </summary>
public sealed partial class ChartsDefaultsRenderTests
{
    [Fact]
    public async Task AChartTheAuthorSaidNothingOfReadsItsDefaults()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<DefaultsView>();
        JsonElement line = ModelOf(html, "line");
        JsonElement bar = ModelOf(html, "bar");

        Assert.True(line.GetProperty("tooltip").GetBoolean());
        Assert.True(line.GetProperty("markers").GetBoolean());
        Assert.False(line.GetProperty("smooth").GetBoolean());
        Assert.False(line.GetProperty("translateSeriesNames").GetBoolean());
        Assert.False(line.GetProperty("hideEmptySeries").GetBoolean());
        Assert.False(bar.GetProperty("stacked").GetBoolean());
        Assert.Equal("Vertical", bar.GetProperty("orientation").GetString());
        Assert.False(bar.TryGetProperty("horizontal", out _));
        Assert.Equal(0, ModelOf(html, "pie").GetProperty("donut").GetDouble());
        Assert.Contains("ui-chart--line", RenderedView.NamedTag(html, "line"), StringComparison.Ordinal);
        Assert.Contains("ui-chart--bar", RenderedView.NamedTag(html, "bar"), StringComparison.Ordinal);
        Assert.Contains("ui-chart--pie", RenderedView.NamedTag(html, "pie"), StringComparison.Ordinal);
        var axes = RenderedView.From(html, "ui-chart__axes");
        axes = axes[..axes.IndexOf("</g>", StringComparison.Ordinal)];
        var firstAxis = axes.IndexOf("ui-chart__axis-line", StringComparison.Ordinal);

        Assert.True(firstAxis >= 0);
        Assert.Equal(-1, axes.IndexOf("ui-chart__axis-line", firstAxis + 1, StringComparison.Ordinal));

        var gauge = RenderedView.NamedTag(html, "gauge");

        Assert.Contains("--ui-gauge-min: 0", gauge, StringComparison.Ordinal);
        Assert.Contains("--ui-gauge-max: 100", gauge, StringComparison.Ordinal);
        Assert.Contains("data-ui-gauge-format=\"N0\"", RenderedView.From(html, "ui-gauge__number"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task AChartReadsWhatTheAuthorSaid()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<SaidView>();
        JsonElement line = ModelOf(html, "line");
        JsonElement bar = ModelOf(html, "bar");

        Assert.False(line.GetProperty("tooltip").GetBoolean());
        Assert.False(line.GetProperty("markers").GetBoolean());
        Assert.True(line.GetProperty("smooth").GetBoolean());
        Assert.True(line.GetProperty("hideEmptySeries").GetBoolean());
        Assert.True(bar.GetProperty("stacked").GetBoolean());
        Assert.True(bar.GetProperty("translateSeriesNames").GetBoolean());
        Assert.Equal("Horizontal", bar.GetProperty("orientation").GetString());
        Assert.Contains("ui-chart--horizontal", RenderedView.NamedTag(html, "bar"), StringComparison.Ordinal);
        Assert.Equal(0.5, ModelOf(html, "pie").GetProperty("donut").GetDouble());

        var gauge = RenderedView.NamedTag(html, "gauge");

        Assert.Contains("--ui-gauge-min: 10", gauge, StringComparison.Ordinal);
        Assert.Contains("--ui-gauge-max: 20", gauge, StringComparison.Ordinal);
        Assert.Contains("data-ui-gauge-format=\"N1\"", RenderedView.From(html, "ui-gauge__number"), StringComparison.Ordinal);
    }

    /// <summary>The model a chart's root carries, as the browser parses it.</summary>
    private static JsonElement ModelOf(string html, string name)
    {
        Match model = ModelPattern().Match(RenderedView.NamedTag(html, name));

        Assert.True(model.Success, $"No model on '{name}'.");

        return JsonElement.Parse(WebUtility.HtmlDecode(model.Groups[1].Value));
    }

    [GeneratedRegex("data-ui-chart=\"([^\"]*)\"")]
    private static partial Regex ModelPattern();

    private static ChartsWordsRow[] Rows()
        => [new ChartsWordsRow { Id = "north", Name = "North", West = 3, East = 4 }, new ChartsWordsRow { Id = "south", Name = "South", West = 1, East = 2 }];

    private sealed class DefaultsView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.defaults";

        protected override IVisualComponent CreateContent()
            => new ContainerComponent()
                .AddChild(new LineChartComponent("line").SetItems(Rows()).SetX(nameof(ChartsWordsRow.West)).AddSeries("east", null, nameof(ChartsWordsRow.East)))
                .AddChild(new BarChartComponent("bar").SetItems(Rows()).SetX(nameof(ChartsWordsRow.Name)).SetXAxis(UIChartAxis.Category()).AddSeries("east", null, nameof(ChartsWordsRow.East)))
                .AddChild(new PieChartComponent("pie").SetItems(Rows()).SetX(nameof(ChartsWordsRow.Name)).SetXAxis(UIChartAxis.Category()).AddSeries("east", null, nameof(ChartsWordsRow.East)))
                .AddChild(new GaugeComponent("gauge").SetValue(5));
    }

    private sealed class SaidView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.said";

        protected override IVisualComponent CreateContent()
            => new ContainerComponent()
                .AddChild(new LineChartComponent("line")
                    .SetItems(Rows())
                    .SetX(nameof(ChartsWordsRow.West))
                    .AddSeries("east", null, nameof(ChartsWordsRow.East))
                    .SetShowTooltip(false)
                    .SetShowMarkers(false)
                    .SetSmooth(true)
                    .SetHideEmptySeries()
                )
                .AddChild(new BarChartComponent("bar")
                    .SetItems(Rows())
                    .SetX(nameof(ChartsWordsRow.Name))
                    .SetXAxis(UIChartAxis.Category())
                    .SetSeriesPath(nameof(ChartsWordsRow.Name), translate: true)
                    .SetValuePath(nameof(ChartsWordsRow.East))
                    .SetOrientation(UIOrientation.Horizontal)
                    .SetStacked(true)
                )
                .AddChild(new PieChartComponent("pie").SetItems(Rows()).SetX(nameof(ChartsWordsRow.Name)).SetXAxis(UIChartAxis.Category()).AddSeries("east", null, nameof(ChartsWordsRow.East)).SetDonut(0.5))
                .AddChild(new GaugeComponent("gauge").SetValue(15).SetRange(10, 20).SetFormat("N1"));
    }
}
