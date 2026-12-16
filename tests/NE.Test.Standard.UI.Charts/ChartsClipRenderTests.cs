using System;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using NE.Standard.UI.Authoring.Components;
using NE.Standard.UI.Authoring.Views;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Components.BuiltIns.Items;
using NE.Standard.UI.Components.BuiltIns.Models;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// The first frame's clip: a narrowed chart standing once cuts at a frame named by its component id; one repeated down a list writes
/// none, as the core writes no id there, since <c>url(#id)</c> takes the first element of that id in the document.
/// </summary>
public sealed partial class ChartsClipRenderTests
{
    [Fact]
    public async Task AChartStandingOnceCutsAtAClipNamedByItsComponentId()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<SingleView>();
        var id = Assert.Single(ClipIdRegex().Matches(html)).Groups["id"].Value;

        Assert.Matches("^ui-[0-9]+-chart-clip$", id);
        Assert.Equal(id, Assert.Single(ClipUseRegex().Matches(html)).Groups["id"].Value);
    }

    [Fact]
    public async Task ARowsChartWritesNoClipOnTheFirstFrame()
    {
        (var html, _) = await ChartsWordsRenderTests.RenderAsync<RowsView>();

        // Both rows' plots are drawn, and the template's the client clones a row from.
        Assert.True(CountOf(html, "ui-chart__plot") >= 2);
        Assert.Empty(ClipIdRegex().Matches(html));
        Assert.Empty(ClipUseRegex().Matches(html));
    }

    private static int CountOf(string html, string text)
    {
        var count = 0;

        for (var at = html.IndexOf(text, StringComparison.Ordinal); at >= 0; at = html.IndexOf(text, at + text.Length, StringComparison.Ordinal))
            count++;

        return count;
    }

    [GeneratedRegex("<clipPath id=\"(?<id>[^\"]+)\"")]
    private static partial Regex ClipIdRegex();

    [GeneratedRegex("clip-path=\"url\\(#(?<id>[^\"]+)\\)\"")]
    private static partial Regex ClipUseRegex();

    private static LineChartComponent NarrowedChart()
        => new LineChartComponent("spark") { VisibleRange = new UIChartWindow(12, 18) }
            .SetItems([
                new ChartsWordsRow { Id = "a", Name = "0", West = 110, East = 1 },
                new ChartsWordsRow { Id = "b", Name = "10", West = 150, East = 1 },
                new ChartsWordsRow { Id = "c", Name = "20", West = 190, East = 1 },
                new ChartsWordsRow { Id = "d", Name = "30", West = 120, East = 1 }
            ])
            .SetX(nameof(ChartsWordsRow.Name))
            .AddSeries("west", "test.west", nameof(ChartsWordsRow.West));

    private sealed class SingleView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.single";

        protected override IVisualComponent CreateContent()
            => NarrowedChart();
    }

    private sealed class RowsView : UIViewBase, IUIViewDefinition
    {
        public static string ViewKey => "test.charts.rows";

        protected override IVisualComponent CreateContent()
            => new ItemsViewComponent("rows")
                .SetTemplate(NarrowedChart())
                .SetItems([new TextItem { Id = "row one", Title = "One" }, new TextItem { Id = "row-2", Title = "Two" }]);
    }
}
