using System;
using System.Collections.Generic;
using NE.Standard.UI.Abstractions.Interaction;
using NE.Standard.UI.Authoring.Components;

namespace NE.Standard.UI.Charts;

/// <summary>
/// What an author wires on a chart beyond a component's own.
/// </summary>
public static class ChartComponentExtensions
{
    private static readonly KeyValuePair<string, UIActionArgument>[] PointClickOffered =
    [
        ChartArguments.Point("point"),
        ChartArguments.Series("series")
    ];

    /// <summary>
    /// Runs <paramref name="command"/> when a point is clicked, with its key as <c>point</c> and its series' as <c>series</c>.
    /// </summary>
    public static T OnPointClick<T>(this T chart, string command)
        where T : ChartComponentBase<T>, IUIComponentDefinition
        => chart.OnPointClick(command, []);

    /// <inheritdoc cref="OnPointClick{T}(T, string)"/>
    public static T OnPointClick<T>(this T chart, string command, params KeyValuePair<string, UIActionArgument>[] arguments)
        where T : ChartComponentBase<T>, IUIComponentDefinition
    {
        ArgumentNullException.ThrowIfNull(chart);

        return chart.On(ChartEvents.PointClick, command, UIAction.WithOffered(arguments, PointClickOffered));
    }

    /// <summary>
    /// Runs <paramref name="command"/> when a point is clicked, appending literal argument values after the offered <c>point</c> and
    /// <c>series</c> keys.
    /// </summary>
    public static T OnPointClickLiteral<T>(this T chart, string command, params KeyValuePair<string, object?>[] arguments)
        where T : ChartComponentBase<T>, IUIComponentDefinition
        => chart.OnPointClick(command, UIActionArgument.Literals(arguments));

    /// <summary>
    /// Runs <paramref name="command"/> when the viewer moves the window, after the bound <c>VisibleRange</c> reached the server.
    /// </summary>
    public static T OnWindowChange<T>(this T chart, string command)
        where T : ChartComponentBase<T>, IUIComponentDefinition
    {
        ArgumentNullException.ThrowIfNull(chart);

        return chart.On(ChartEvents.WindowChange, command);
    }

    /// <inheritdoc cref="OnWindowChange{T}(T, string)"/>
    public static T OnWindowChange<T>(this T chart, string command, params KeyValuePair<string, UIActionArgument>[] arguments)
        where T : ChartComponentBase<T>, IUIComponentDefinition
    {
        ArgumentNullException.ThrowIfNull(chart);

        return chart.On(ChartEvents.WindowChange, command, arguments);
    }

    /// <summary>
    /// Runs <paramref name="command"/> when the viewer moves the window, with literal argument values; the window itself reaches the
    /// server through the bound <c>VisibleRange</c>, as with every form.
    /// </summary>
    public static T OnWindowChangeLiteral<T>(this T chart, string command, params KeyValuePair<string, object?>[] arguments)
        where T : ChartComponentBase<T>, IUIComponentDefinition
    {
        ArgumentNullException.ThrowIfNull(chart);

        return chart.OnLiteral(ChartEvents.WindowChange, command, arguments);
    }
}
