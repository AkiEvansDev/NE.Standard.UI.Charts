using System.Collections.Generic;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Primitives.Interaction;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>A chart's events take literal arguments as their other forms take bound ones.</summary>
public sealed class ChartEventShapeTests
{
    [Fact]
    public void APointClickAndAWindowChangeTakeLiteralArguments()
    {
        KeyValuePair<string, object?> page = new("page", "sales");
        LineChartComponent chart = new LineChartComponent("sales").OnPointClickLiteral("Open", page).OnWindowChangeLiteral("Reload", page);

        Assert.Collection(chart.Events,
            pointClick =>
            {
                Assert.Equal(ChartEvents.PointClick, pointClick.Name);
                Assert.Equal(UIActionArgumentKind.Literal, pointClick.Action.Arguments["page"].Kind);
                Assert.Equal("sales", pointClick.Action.Arguments["page"].Value);
            },
            windowChange =>
            {
                Assert.Equal(ChartEvents.WindowChange, windowChange.Name);
                Assert.Equal("sales", windowChange.Action.Arguments["page"].Value);
            });
    }
}
